import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import type { NetworkProxyConfig } from "@agy-desktop/shared";
import { resolveAgySpawnSpec } from "./binary.ts";
import { snapshotKeychainTokenToProfile } from "./keychainImport.ts";
import {
  type AgyProfile,
  buildAgyArgs,
  buildAgyEnv,
  cleanupTempDirWithRetry,
  createProcessTempDir,
  hasOAuthToken,
  prepareCliQuotaEnv,
} from "./profile.ts";
import {
  extractAuthUrlFromText,
  type ParsedAuthorizationUrl,
  validateLoginResponse,
} from "./stream-filter.ts";

const execFileAsync = promisify(execFile);

export async function killProcessTree(pid: number | undefined): Promise<void> {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      await execFileAsync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        timeout: 5_000,
        windowsHide: true,
      });
    } catch {
      // process may already have exited
    }
  } else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // ignore
      }
    }
  }
}

export interface OAuthTokenSyncResult {
  synced: boolean;
  source: "profile_file" | "system_keychain" | "none";
  email?: string | null;
  error?: string;
}

/**
 * Ensures the target isolated profile has an on-disk OAuth token + mirrored CLI quota home
 * immediately after `agy acp --login` exits with code 0.
 *
 * On Windows, recent `agy` CLI builds (e.g. v1.5.18+) write the freshly minted OAuth token
 * into the OS Credential Manager (`gemini:antigravity`) instead of `profile.tokenPath`.
 * Falling back to a read-only snapshot from the OS keyring keeps the isolated profile
 * immediately authenticated without forcing the user to manually click "Import Account".
 */
export async function ensureIsolatedOAuthTokenSynced(
  profile: AgyProfile,
  snapshotFromKeychain: (
    target: AgyProfile,
  ) => Promise<{ ok: boolean; email: string | null; error?: string }> = (target) =>
    snapshotKeychainTokenToProfile(target),
): Promise<OAuthTokenSyncResult> {
  if (hasOAuthToken(profile)) {
    try {
      prepareCliQuotaEnv(profile, {});
    } catch {
      // Best-effort CLI quota mirror
    }
    return { synced: true, source: "profile_file" };
  }
  const snap = await snapshotFromKeychain(profile);
  if (snap.ok && hasOAuthToken(profile)) {
    return {
      synced: true,
      source: "system_keychain",
      email: snap.email,
    };
  }
  return {
    synced: false,
    source: "none",
    email: snap.email,
    error: snap.error,
  };
}

interface ActiveLoginFlow {
  child: ChildProcessWithoutNullStreams;
  tempDir: string;
  profile: AgyProfile;
  authMethod: "oauth-personal" | "oauth-business";
  pendingUrl: ParsedAuthorizationUrl | null;
  exitPromise: Promise<{
    code: number | null;
    stderr: string;
    tokenSynced: boolean;
    syncError?: string;
  }>;
}

export class AntigravityAuthManager {
  private activeLogin: ActiveLoginFlow | null = null;

  get isLoginInProgress(): boolean {
    return this.activeLogin !== null;
  }

  get pendingAuthUrl(): string | null {
    return this.activeLogin?.pendingUrl?.authorizationUrl ?? null;
  }

  hasOAuthToken(profile: AgyProfile): boolean {
    return hasOAuthToken(profile);
  }

  async startOAuthLogin(options: {
    binaryPath: string;
    profile: AgyProfile;
    authMethod?: "oauth-personal" | "oauth-business";
    networkProxy?: NetworkProxyConfig | null;
    startupTimeoutMs?: number;
    onLoginComplete?: (info: {
      ok: boolean;
      profile: AgyProfile;
      authMethod: "oauth-personal" | "oauth-business";
      syncedFromKeychain: boolean;
    }) => void | Promise<void>;
  }): Promise<{ authUrl: string }> {
    await this.cancelLogin();

    const authMethod = options.authMethod ?? "oauth-personal";
    const tempDir = createProcessTempDir();
    const args = buildAgyArgs(options.profile, ["--login"]);
    const env = buildAgyEnv({
      profile: options.profile,
      tempDir,
      authMethod,
      networkProxy: options.networkProxy,
      forLogin: true,
    });

    const spec = resolveAgySpawnSpec(options.binaryPath, args);
    const child = spawn(spec.command, spec.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
      windowsVerbatimArguments: Boolean(spec.windowsVerbatimArguments),
      detached: process.platform !== "win32",
    });

    let stderrBuf = "";
    let resolvedUrl = false;

    const urlPromise = new Promise<ParsedAuthorizationUrl>((resolve, reject) => {
      let urlDebounce: NodeJS.Timeout | null = null;
      const clearTimers = () => {
        clearTimeout(timeout);
        if (urlDebounce) {
          clearTimeout(urlDebounce);
          urlDebounce = null;
        }
      };

      const timeout = setTimeout(() => {
        if (!resolvedUrl) {
          clearTimers();
          reject(
            new Error(
              "Antigravity 登录启动超时（90s）。请检查网络连接（尤其排查异常 IPv6）后重试。",
            ),
          );
        }
      }, options.startupTimeoutMs ?? 90_000);

      const tryResolveUrl = (allowPartialLine: boolean) => {
        if (resolvedUrl) return;
        const parsed = extractAuthUrlFromText(stderrBuf);
        if (!parsed) return;
        // Wait for trailing whitespace/newline after the URL so a URL split across two pipe
        // chunks is never truncated prematurely; fall back after a short debounce if no newline follows.
        const urlEndIdx =
          stderrBuf.indexOf(parsed.authorizationUrl) + parsed.authorizationUrl.length;
        const hasTerminator = urlEndIdx < stderrBuf.length && /\s/.test(stderrBuf[urlEndIdx] ?? "");
        if (hasTerminator || allowPartialLine) {
          resolvedUrl = true;
          clearTimers();
          resolve(parsed);
          return;
        }
        if (urlDebounce) clearTimeout(urlDebounce);
        urlDebounce = setTimeout(() => tryResolveUrl(true), 80);
      };

      const inspectChunk = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stderrBuf = (stderrBuf + text).slice(-16384);
        if (resolvedUrl) return;
        tryResolveUrl(false);
      };

      child.stdout.on("data", inspectChunk);
      child.stderr.on("data", inspectChunk);
      child.once("error", (err) => {
        if (!resolvedUrl) {
          clearTimers();
          reject(err);
        }
      });
      child.once("exit", (code) => {
        if (!resolvedUrl) {
          tryResolveUrl(true);
        }
        if (!resolvedUrl) {
          clearTimers();
          reject(
            new Error(
              `agy acp --login 在返回授权链接前退出 (code=${String(code)}): ${stderrBuf.trim()}`,
            ),
          );
        }
      });
    });

    const exitPromise = new Promise<{
      code: number | null;
      stderr: string;
      tokenSynced: boolean;
      syncError?: string;
    }>((resolve) => {
      child.once("exit", (code) => {
        void (async () => {
          void cleanupTempDirWithRetry(tempDir);
          let tokenSynced = false;
          let syncError: string | undefined;
          let syncedFromKeychain = false;
          if (code === 0) {
            const syncRes = await ensureIsolatedOAuthTokenSynced(options.profile).catch(
              (err): OAuthTokenSyncResult => ({
                synced: false,
                source: "none",
                error: err instanceof Error ? err.message : String(err),
              }),
            );
            tokenSynced = syncRes.synced;
            syncError = syncRes.error;
            syncedFromKeychain = syncRes.source === "system_keychain";
          }
          if (this.activeLogin?.child === child) {
            this.activeLogin = null;
          }
          if (code === 0 && tokenSynced && options.onLoginComplete) {
            try {
              await options.onLoginComplete({
                ok: true,
                profile: options.profile,
                authMethod,
                syncedFromKeychain,
              });
            } catch {
              // Best-effort post-login hook
            }
          }
          resolve({ code, stderr: stderrBuf, tokenSynced, syncError });
        })();
      });
    });

    const flow: ActiveLoginFlow = {
      child,
      tempDir,
      profile: options.profile,
      authMethod,
      pendingUrl: null,
      exitPromise,
    };
    this.activeLogin = flow;

    try {
      const parsed = await urlPromise;
      flow.pendingUrl = parsed;
      return { authUrl: parsed.authorizationUrl };
    } catch (err) {
      await this.cancelLogin();
      throw err;
    }
  }

  async submitOAuthCode(codeOrUrl: string): Promise<{ ok: boolean; error?: string }> {
    const flow = this.activeLogin;
    if (!flow) {
      return { ok: false, error: "当前没有进行中的登录流程，请重新点击登录。" };
    }

    const validated = validateLoginResponse(flow.pendingUrl, codeOrUrl);
    if (!validated) {
      return {
        ok: false,
        error: "授权码或回调 URL 格式无效（或 state 不匹配），请完整复制授权结果后重试。",
      };
    }

    if (!flow.child.stdin.writable) {
      return { ok: false, error: "登录进程已关闭，请重新发起登录。" };
    }

    flow.child.stdin.write(`${validated}\n`, "utf8");
    flow.child.stdin.end();

    let loginTimer: NodeJS.Timeout | null = null;
    const result = await Promise.race([
      flow.exitPromise,
      new Promise<{
        code: number | null;
        stderr: string;
        tokenSynced: boolean;
        syncError?: string;
      }>((resolve) => {
        loginTimer = setTimeout(
          () => resolve({ code: -1, stderr: "等待登录确认超时（30s）", tokenSynced: false }),
          30_000,
        );
      }),
    ]).finally(() => {
      if (loginTimer) clearTimeout(loginTimer);
    });

    if (result.code === 0) {
      if (!result.tokenSynced) {
        return {
          ok: false,
          error:
            result.syncError ||
            "登录已完成，但未能同步凭证到当前隔离账号目录，请点击「导入到当前账号」或重试。",
        };
      }
      return { ok: true };
    }
    await this.cancelLogin();
    return {
      ok: false,
      error: `登录失败 (code=${String(result.code)}): ${result.stderr.trim() || "请重试"}`,
    };
  }

  async cancelLogin(): Promise<void> {
    const flow = this.activeLogin;
    if (!flow) return;
    this.activeLogin = null;
    await killProcessTree(flow.child.pid);
    await cleanupTempDirWithRetry(flow.tempDir);
  }

  async logout(profile: AgyProfile): Promise<void> {
    await this.cancelLogin();
    try {
      fs.rmSync(profile.tokenPath, { force: true });
    } catch {
      // ignore
    }
  }
}
