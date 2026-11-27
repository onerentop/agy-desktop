import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import type { NetworkProxyConfig } from "@agy-desktop/shared";
import {
  type AgyProfile,
  buildAgyArgs,
  buildAgyEnv,
  cleanupTempDirWithRetry,
  createProcessTempDir,
  hasOAuthToken,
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

interface ActiveLoginFlow {
  child: ChildProcessWithoutNullStreams;
  tempDir: string;
  pendingUrl: ParsedAuthorizationUrl | null;
  exitPromise: Promise<{ code: number | null; stderr: string }>;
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
  }): Promise<{ authUrl: string }> {
    await this.cancelLogin();

    const tempDir = createProcessTempDir();
    const args = buildAgyArgs(options.profile, ["--login"]);
    const env = buildAgyEnv({
      profile: options.profile,
      tempDir,
      authMethod: options.authMethod ?? "oauth-personal",
      networkProxy: options.networkProxy,
      forLogin: true,
    });

    const child = spawn(options.binaryPath, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
    });

    let stderrBuf = "";
    let resolvedUrl = false;

    const urlPromise = new Promise<ParsedAuthorizationUrl>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (!resolvedUrl) {
          reject(
            new Error(
              "Antigravity 登录启动超时（90s）。请检查网络连接（尤其排查异常 IPv6）后重试。",
            ),
          );
        }
      }, options.startupTimeoutMs ?? 90_000);

      const inspectChunk = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stderrBuf = (stderrBuf + text).slice(-8192);
        if (resolvedUrl) return;
        const parsed = extractAuthUrlFromText(text);
        if (parsed) {
          resolvedUrl = true;
          clearTimeout(timeout);
          resolve(parsed);
        }
      };

      child.stdout.on("data", inspectChunk);
      child.stderr.on("data", inspectChunk);
      child.once("error", (err) => {
        if (!resolvedUrl) {
          clearTimeout(timeout);
          reject(err);
        }
      });
      child.once("exit", (code) => {
        if (!resolvedUrl) {
          clearTimeout(timeout);
          reject(
            new Error(
              `agy acp --login 在返回授权链接前退出 (code=${String(code)}): ${stderrBuf.trim()}`,
            ),
          );
        }
      });
    });

    const exitPromise = new Promise<{ code: number | null; stderr: string }>((resolve) => {
      child.once("exit", (code) => {
        void cleanupTempDirWithRetry(tempDir);
        if (this.activeLogin?.child === child) {
          this.activeLogin = null;
        }
        resolve({ code, stderr: stderrBuf });
      });
    });

    const flow: ActiveLoginFlow = {
      child,
      tempDir,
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

    const result = await Promise.race([
      flow.exitPromise,
      new Promise<{ code: number | null; stderr: string }>((resolve) =>
        setTimeout(() => resolve({ code: -1, stderr: "等待登录确认超时（30s）" }), 30_000),
      ),
    ]);

    if (result.code === 0) {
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
