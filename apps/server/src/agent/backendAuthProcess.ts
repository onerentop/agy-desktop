import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveAgySpawnSpec, validateElicitationUrl } from "@agy-desktop/antigravity-acp";
import type { AcpAuthMethod, AgentBackendKind, BackendAuthFlowState } from "@agy-desktop/shared";
import type { BackendAuthFlowEntry } from "./types.ts";

export interface BackendAuthProcessContext {
  authFlowsByBackend: Map<string, BackendAuthFlowEntry>;
  emitBackendAuthFlow: (
    state: Omit<BackendAuthFlowState, "commandHint" | "availableMethods" | "acceptsAuthCode"> & {
      commandHint?: string | null;
      availableMethods?: AcpAuthMethod[];
      acceptsAuthCode?: boolean;
    },
    attemptId?: string,
  ) => BackendAuthFlowState;
  verifyBackendAuth: (backendId: string) => Promise<BackendAuthFlowState>;
}

export class BackendAuthProcessHelper {
  private readonly ctx: BackendAuthProcessContext;

  constructor(ctx: BackendAuthProcessContext) {
    this.ctx = ctx;
  }

  augmentBuiltinEnvAuthMethods(kind: AgentBackendKind, methods: AcpAuthMethod[]): AcpAuthMethod[] {
    if (methods.some((m) => m.type === "env_var")) {
      return methods;
    }
    const envVarName =
      kind === "claude-code"
        ? "ANTHROPIC_API_KEY"
        : kind === "codex"
          ? "OPENAI_API_KEY"
          : kind === "gemini-cli"
            ? "GEMINI_API_KEY"
            : null;
    if (!envVarName) {
      return methods;
    }
    return [
      ...methods,
      {
        id: "__agy_env_api_key__",
        name: "API Key 密钥配置",
        description: `直接配置加密存储的 ${envVarName} 环境变量`,
        type: "env_var",
        envVarNames: [envVarName],
        link:
          kind === "claude-code"
            ? "https://console.anthropic.com/settings/keys"
            : kind === "codex"
              ? "https://platform.openai.com/api-keys"
              : "https://aistudio.google.com/app/apikey",
      },
    ];
  }

  isBackgroundCliBrowserOAuthMethod(method?: AcpAuthMethod | null): boolean {
    if (method?.type !== "terminal" || !Array.isArray(method.args)) {
      return false;
    }
    const lowerArgs = method.args.map((a) => a.trim().toLowerCase());
    return lowerArgs.includes("auth") && lowerArgs.includes("login");
  }

  buildCleanAuthChildEnv(extraEnv: Record<string, string>): Record<string, string> {
    const childEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      const upper = k.toUpperCase();
      if (
        upper === "ELECTRON_RUN_AS_NODE" ||
        upper === "CHROME_CRASHPAD_PIPE_NAME" ||
        upper === "NO_BROWSER" ||
        upper === "SSH_CONNECTION" ||
        upper === "SSH_CLIENT" ||
        upper === "SSH_TTY" ||
        upper === "CLAUDE_CODE_REMOTE" ||
        upper === "CLAUDECODE" ||
        upper === "CLAUDE_CODE_ENTRYPOINT"
      ) {
        continue;
      }
      childEnv[k] = v;
    }
    for (const [k, v] of Object.entries(extraEnv)) {
      childEnv[k] = v;
    }
    return childEnv;
  }

  launchBackgroundCliOAuthProcess(opts: {
    backendId: string;
    attemptId: string;
    cwd: string;
    env: Record<string, string>;
    command: string;
    args: string[];
    displayCommand: string;
    methodId: string;
    availableMethods: AcpAuthMethod[];
    link: string | null;
  }): { started: boolean; pid?: number } {
    const childEnv = this.buildCleanAuthChildEnv(opts.env);
    const spawnSpec = resolveAgySpawnSpec(opts.command, opts.args);
    const child = spawn(spawnSpec.command, spawnSpec.args, {
      cwd: opts.cwd,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: Boolean(spawnSpec.windowsVerbatimArguments),
    });

    const entry = this.ctx.authFlowsByBackend.get(opts.backendId);
    if (entry && entry.attemptId === opts.attemptId) {
      entry.authChild = child;
    }

    let outputTail = "";
    let lastCapturedUrl: string | null = null;
    const handleOutputChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (!text) return;
      outputTail = (outputTail + text).slice(-8192);
      const active = this.ctx.authFlowsByBackend.get(opts.backendId);
      if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
        return;
      }
      const urls = text.match(/https?:\/\/[^\s"'<>)\]`]+/g) ?? [];
      let nextUrl = lastCapturedUrl;
      for (const candidate of urls) {
        const cleaned = candidate.replace(/[.,;!?]+$/, "");
        const validated = validateElicitationUrl(cleaned);
        if (validated) {
          nextUrl = validated;
        }
      }
      const mentionsCodePrompt = /paste\s+code/i.test(text);
      if (
        (nextUrl && nextUrl !== lastCapturedUrl) ||
        (mentionsCodePrompt && !active.state.acceptsAuthCode)
      ) {
        lastCapturedUrl = nextUrl;
        this.ctx.emitBackendAuthFlow({
          ...active.state,
          phase: "waiting",
          flowId: opts.methodId,
          methodId: opts.methodId,
          authUrl: nextUrl,
          acceptsAuthCode: true,
          commandHint: opts.displayCommand,
          availableMethods: opts.availableMethods,
          link: opts.link,
          message:
            "已在系统浏览器打开授权页面；若未自动跳转可点击「打开浏览器」，或粘贴授权码完成登录。",
        });
      }
    };

    child.stdout?.on("data", handleOutputChunk);
    child.stderr?.on("data", handleOutputChunk);

    child.once("error", (err) => {
      const active = this.ctx.authFlowsByBackend.get(opts.backendId);
      if (active?.authChild === child) {
        active.authChild = undefined;
      }
      if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
        return;
      }
      this.ctx.emitBackendAuthFlow({
        backendId: opts.backendId,
        phase: "failed",
        flowId: opts.methodId,
        methodId: opts.methodId,
        authUrl: null,
        terminalId: null,
        commandHint: opts.displayCommand,
        acceptsAuthCode: false,
        requiredEnvVars: [],
        availableMethods: opts.availableMethods,
        link: opts.link,
        message: `启动后台 OAuth 登录失败: ${err.message}`,
      });
    });

    child.once("exit", (code) => {
      const active = this.ctx.authFlowsByBackend.get(opts.backendId);
      if (active?.authChild === child) {
        active.authChild = undefined;
      }
      if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
        return;
      }
      if (code === 0) {
        void this.ctx.verifyBackendAuth(opts.backendId).catch(() => {});
        return;
      }
      const tailSummary = outputTail
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3)
        .join(" | ");
      this.ctx.emitBackendAuthFlow({
        backendId: opts.backendId,
        phase: "failed",
        flowId: opts.methodId,
        methodId: opts.methodId,
        authUrl: lastCapturedUrl,
        terminalId: null,
        commandHint: opts.displayCommand,
        acceptsAuthCode: false,
        requiredEnvVars: [],
        availableMethods: opts.availableMethods,
        link: opts.link,
        message: tailSummary
          ? `CLI 登录退出 (code=${String(code)}): ${tailSummary}`
          : `CLI 登录退出 (code=${String(code)})，可尝试点击「打开终端登录」。`,
      });
    });

    return { started: true, pid: child.pid };
  }

  launchExternalAuthCommandWindow(opts: {
    backendId: string;
    attemptId: string;
    label: string;
    cwd: string;
    env: Record<string, string>;
    command: string;
    args: string[];
    displayCommand: string;
  }): { started: boolean; pid?: number } {
    const childEnv = this.buildCleanAuthChildEnv(opts.env);

    if (process.platform === "win32") {
      childEnv.AGY_AUTH_EXE = opts.command;
      childEnv.AGY_AUTH_ARGS_JSON = JSON.stringify(opts.args);
      childEnv.AGY_AUTH_DISPLAY = opts.displayCommand;
      childEnv.AGY_AUTH_TITLE = opts.label;
      childEnv.AGY_AUTH_CWD = opts.cwd;
      const innerPsScript = [
        "$OutputEncoding = [System.Text.Encoding]::UTF8",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        'try { $Host.UI.RawUI.WindowTitle = "AGY Auth - $env:AGY_AUTH_TITLE" } catch {}',
        'Write-Host "=== AGY Desktop Auth: $env:AGY_AUTH_TITLE ===" -ForegroundColor Cyan',
        'Write-Host "> $env:AGY_AUTH_DISPLAY" -ForegroundColor Yellow',
        'Write-Host "Loading interactive login (may take a few seconds)..." -ForegroundColor DarkGray',
        "$cmdArgs = @()",
        "if ($env:AGY_AUTH_ARGS_JSON) { $parsed = $env:AGY_AUTH_ARGS_JSON | ConvertFrom-Json; if ($parsed -is [System.Array]) { $cmdArgs = $parsed } elseif ($null -ne $parsed) { $cmdArgs = @($parsed) } }",
        "$code = 1",
        "try {",
        "  & $env:AGY_AUTH_EXE @cmdArgs",
        "  $code = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }",
        "} catch {",
        "  Write-Host $_ -ForegroundColor Red",
        "  $code = 1",
        "}",
        "if ($code -ne 0) {",
        '  Write-Host "`n[Auth exited with code $code] Press Enter to close..." -ForegroundColor Red',
        "  Read-Host | Out-Null",
        "}",
        "exit $code",
      ].join("\n");
      childEnv.AGY_AUTH_INNER_B64 = Buffer.from(innerPsScript, "utf16le").toString("base64");
      const outerPsScript = [
        '$p = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoLogo", "-NoProfile", "-EncodedCommand", $env:AGY_AUTH_INNER_B64) -WorkingDirectory $env:AGY_AUTH_CWD -WindowStyle Normal -Wait -PassThru',
        "if ($null -eq $p) { exit 1 }",
        "exit $p.ExitCode",
      ].join("\n");
      const outerEncoded = Buffer.from(outerPsScript, "utf16le").toString("base64");
      const child = spawn(
        "powershell.exe",
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-EncodedCommand",
          outerEncoded,
        ],
        {
          cwd: opts.cwd,
          env: childEnv,
          detached: false,
          stdio: "ignore",
          windowsHide: true,
        },
      );
      const entry = this.ctx.authFlowsByBackend.get(opts.backendId);
      if (entry && entry.attemptId === opts.attemptId) {
        entry.authChild = child;
      }
      child.once("error", () => {
        const active = this.ctx.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
      });
      child.once("exit", (code) => {
        const active = this.ctx.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
        if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
          return;
        }
        if (code === 0) {
          void this.ctx.verifyBackendAuth(opts.backendId).catch(() => {});
        }
      });
      return { started: true, pid: child.pid };
    }

    if (process.platform === "darwin") {
      const esc = (val: string) => `'${val.replace(/'/g, "'\\''")}'`;
      const scriptPath = path.join(
        os.tmpdir(),
        `agy-auth-${crypto.randomBytes(6).toString("hex")}.command`,
      );
      const cmdLine = [opts.command, ...opts.args].map(esc).join(" ");
      const script = [
        "#!/bin/sh",
        `cd ${esc(opts.cwd)} || exit 1`,
        `printf '%s\\n' ${esc(`=== AGY Desktop Auth: ${opts.label} ===`)}`,
        `printf '%s\\n' ${esc(`> ${opts.displayCommand}`)}`,
        cmdLine,
        "code=$?",
        'if [ "$code" -ne 0 ]; then printf "\\n[Auth exited with code %s] Press Enter to close...\\n" "$code"; read _; fi',
        "exit $code",
      ].join("\n");
      fs.writeFileSync(scriptPath, `${script}\n`, { mode: 0o700 });
      const child = spawn("/usr/bin/open", ["-W", scriptPath], {
        cwd: opts.cwd,
        env: childEnv,
        stdio: "ignore",
      });
      const entry = this.ctx.authFlowsByBackend.get(opts.backendId);
      if (entry && entry.attemptId === opts.attemptId) {
        entry.authChild = child;
      }
      child.once("error", () => {
        const active = this.ctx.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
      });
      child.once("exit", () => {
        const active = this.ctx.authFlowsByBackend.get(opts.backendId);
        if (active?.authChild === child) {
          active.authChild = undefined;
        }
        try {
          fs.unlinkSync(scriptPath);
        } catch {
          // ignore
        }
        if (!active || active.attemptId !== opts.attemptId || active.state.phase === "cancelled") {
          return;
        }
        void this.ctx.verifyBackendAuth(opts.backendId).catch(() => {});
      });
      return { started: true, pid: child.pid };
    }

    return { started: false };
  }
}
