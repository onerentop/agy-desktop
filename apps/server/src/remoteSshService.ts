import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  Project,
  RemoteDirEntry,
  RemoteHost,
  RemoteHostAuthKind,
  RemoteProbeResult,
} from "@agy-desktop/shared";
import type { RustHostClient } from "./hostClient.ts";
import type { SecretStore } from "./secrets.ts";

const SSH_PASSWORD_SECRET_PREFIX = "remote-ssh-pw:";

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function validateSshHostParams(input: {
  host: string;
  username: string;
  port?: number;
  identityFile?: string | null;
}): void {
  const host = input.host.trim();
  const username = input.username.trim();
  const port = input.port ?? 22;

  if (!host || host.startsWith("-") || /\s/.test(host) || hasControlChars(host)) {
    throw new Error(
      "Invalid SSH host: must not be empty, start with '-', or contain whitespace/control characters",
    );
  }
  if (!/^[a-zA-Z0-9._:[\]-]+$/.test(host)) {
    throw new Error("Invalid SSH host characters");
  }
  if (!username || username.startsWith("-") || /\s/.test(username) || hasControlChars(username)) {
    throw new Error(
      "Invalid SSH username: must not be empty, start with '-', or contain whitespace/control characters",
    );
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) {
    throw new Error("Invalid SSH username characters");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SSH port must be between 1 and 65535");
  }
  if (input.identityFile) {
    const idFile = input.identityFile.trim();
    if (idFile.startsWith("-") || hasControlChars(idFile)) {
      throw new Error("Invalid SSH identity file path");
    }
  }
}

export function escapeRemoteShellPath(rawPath: string): string {
  if (!rawPath || hasControlChars(rawPath)) {
    throw new Error("Invalid remote path");
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Remote path is required");
  }
  if (trimmed === "~") {
    return '"$HOME"';
  }
  if (trimmed.startsWith("~/")) {
    const rest = trimmed.slice(2);
    if (!rest) return '"$HOME"';
    return `"$HOME"/'${rest.replace(/'/g, "'\\''")}'`;
  }
  return `'${trimmed.replace(/'/g, "'\\''")}'`;
}

export function buildSshArgs(
  host: Pick<RemoteHost, "host" | "port" | "username" | "authKind" | "identityFile">,
  remoteCommand: string,
  options?: { usePasswordAskpass?: boolean },
): string[] {
  validateSshHostParams({
    host: host.host,
    username: host.username,
    port: host.port,
    identityFile: host.identityFile,
  });
  if (!remoteCommand || hasControlChars(remoteCommand)) {
    throw new Error("Invalid remote SSH command");
  }

  const useAskpass = Boolean(options?.usePasswordAskpass && host.authKind === "password");
  const args: string[] = [
    ...(useAskpass
      ? [
          "-o",
          "BatchMode=no",
          "-o",
          "PreferredAuthentications=password,keyboard-interactive",
          "-o",
          "PubkeyAuthentication=no",
          "-o",
          "NumberOfPasswordPrompts=1",
        ]
      : ["-o", "BatchMode=yes"]),
    "-o",
    "ConnectTimeout=8",
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-p",
    String(host.port),
  ];

  if (host.authKind === "key" && host.identityFile?.trim()) {
    args.push("-i", host.identityFile.trim());
  }

  // `--` terminates SSH option parsing so target can never be interpreted as a flag
  args.push("--", `${host.username.trim()}@${host.host.trim()}`, remoteCommand);
  return args;
}

export function parseProbeOutput(stdout: string): {
  osInfo: string | null;
  agyVersion: string | null;
} {
  let osInfo: string | null = null;
  let agyVersion: string | null = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("AGY_OS=")) {
      const val = line.slice("AGY_OS=".length).trim();
      if (val && val !== "unknown") osInfo = val;
    } else if (line.startsWith("AGY_VER=")) {
      const val = line.slice("AGY_VER=".length).trim();
      if (val && val !== "not-found") agyVersion = val;
    }
  }
  return { osInfo, agyVersion };
}

function createTempAskpassScript(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ssh-askpass-"));
  if (process.platform === "win32") {
    const scriptPath = path.join(dir, "askpass.cmd");
    // Use PowerShell to read $env:AGY_SSH_ASKPASS_SECRET directly so cmd.exe never expands
    // %VAR% or interprets shell metacharacters (&, |, <, >, ^, %) inside passwords.
    fs.writeFileSync(
      scriptPath,
      '@echo off\r\npowershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "[Console]::Out.WriteLine($env:AGY_SSH_ASKPASS_SECRET)"\r\n',
      "utf8",
    );
    return scriptPath;
  }
  const scriptPath = path.join(dir, "askpass.sh");
  fs.writeFileSync(scriptPath, '#!/bin/sh\nprintf "%s\\n" "$AGY_SSH_ASKPASS_SECRET"\n', {
    encoding: "utf8",
    mode: 0o700,
  });
  return scriptPath;
}

function cleanupAskpassScript(scriptPath: string | null): void {
  if (!scriptPath) return;
  try {
    fs.rmSync(path.dirname(scriptPath), { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

function runSshCommand(
  args: string[],
  timeoutMs = 12_000,
  password?: string | null,
): Promise<{ stdout: string; stderr: string }> {
  let askpassPath: string | null = null;
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (password) {
    askpassPath = createTempAskpassScript();
    env.SSH_ASKPASS = askpassPath;
    env.SSH_ASKPASS_REQUIRE = "force";
    env.DISPLAY = env.DISPLAY || "agy:0";
    env.AGY_SSH_ASKPASS_SECRET = password;
  }

  return new Promise((resolve, reject) => {
    try {
      execFile(
        "ssh",
        args,
        {
          timeout: timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
          env,
        },
        (err, stdout, stderr) => {
          cleanupAskpassScript(askpassPath);
          if (err) {
            const detail = stderr.trim() || err.message;
            reject(new Error(detail));
            return;
          }
          resolve({ stdout, stderr });
        },
      );
    } catch (err) {
      cleanupAskpassScript(askpassPath);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export class RemoteSshService {
  private readonly host: RustHostClient;
  private readonly secrets: SecretStore;

  constructor(deps: { host: RustHostClient; secrets: SecretStore }) {
    this.host = deps.host;
    this.secrets = deps.secrets;
  }

  private hydrateHost(row: RemoteHost): RemoteHost {
    const ok = row.lastProbeOk;
    let lastProbeStatus: string | null = row.lastProbeStatus ?? null;
    let lastProbeMessage: string | null = row.lastProbeMessage ?? null;

    if (ok === true) {
      lastProbeStatus = "ok";
      const parts = [
        row.lastProbeOs?.trim() || null,
        row.lastProbeAgyVersion?.trim() ? `agy ${row.lastProbeAgyVersion.trim()}` : null,
      ].filter(Boolean);
      lastProbeMessage = parts.length > 0 ? parts.join(" · ") : "Connected";
    } else if (ok === false) {
      lastProbeStatus = "error";
      lastProbeMessage = row.lastProbeOs?.trim() || "Probe failed";
    }

    return {
      ...row,
      lastProbeStatus,
      lastProbeMessage,
      hasPassword: Boolean(this.secrets.get(`${SSH_PASSWORD_SECRET_PREFIX}${row.id}`)),
    };
  }

  async listHosts(): Promise<RemoteHost[]> {
    const rows = await this.host.call("remoteHost.list", {});
    return rows.map((row) => this.hydrateHost(row));
  }

  async createHost(input: {
    name: string;
    host: string;
    port?: number;
    username: string;
    authKind: RemoteHostAuthKind;
    identityFile?: string | null;
    password?: string;
  }): Promise<RemoteHost> {
    validateSshHostParams({
      host: input.host,
      username: input.username,
      port: input.port ?? 22,
      identityFile: input.identityFile,
    });
    const created = await this.host.call("remoteHost.create", {
      name: input.name.trim(),
      host: input.host.trim(),
      port: input.port ?? 22,
      username: input.username.trim(),
      authKind: input.authKind,
      identityFile: input.identityFile?.trim() || null,
    });
    if (input.password && input.password.length > 0) {
      this.secrets.set(`${SSH_PASSWORD_SECRET_PREFIX}${created.id}`, input.password, {
        preserveWhitespace: true,
      });
    }
    return this.hydrateHost(created);
  }

  async updateHost(input: {
    id: string;
    name?: string;
    host?: string;
    port?: number;
    username?: string;
    authKind?: RemoteHostAuthKind;
    identityFile?: string | null;
    password?: string;
    clearPassword?: boolean;
  }): Promise<RemoteHost> {
    const existing = await this.host.call("remoteHost.get", { id: input.id });
    if (!existing) throw new Error(`Remote host not found: ${input.id}`);
    validateSshHostParams({
      host: input.host ?? existing.host,
      username: input.username ?? existing.username,
      port: input.port ?? existing.port,
      identityFile: input.identityFile !== undefined ? input.identityFile : existing.identityFile,
    });
    const updated = await this.host.call("remoteHost.update", {
      id: input.id,
      name: input.name?.trim(),
      host: input.host?.trim(),
      port: input.port,
      username: input.username?.trim(),
      authKind: input.authKind,
      identityFile:
        input.identityFile !== undefined ? input.identityFile?.trim() || null : undefined,
    });
    if (input.clearPassword) {
      this.secrets.delete(`${SSH_PASSWORD_SECRET_PREFIX}${input.id}`);
    } else if (input.password && input.password.length > 0) {
      this.secrets.set(`${SSH_PASSWORD_SECRET_PREFIX}${input.id}`, input.password, {
        preserveWhitespace: true,
      });
    }
    return this.hydrateHost(updated);
  }

  async deleteHost(id: string): Promise<void> {
    this.secrets.delete(`${SSH_PASSWORD_SECRET_PREFIX}${id}`);
    await this.host.call("remoteHost.delete", { id });
  }

  private resolvePasswordForHost(record: RemoteHost): string | null {
    if (record.authKind !== "password") return null;
    const secret = this.secrets.get(`${SSH_PASSWORD_SECRET_PREFIX}${record.id}`);
    if (!secret) {
      throw new Error(
        `SSH host "${record.name}" uses password auth, but no password is saved. Save a password in Settings → Remote SSH.`,
      );
    }
    return secret;
  }

  async probeHost(id: string): Promise<RemoteProbeResult> {
    const record = await this.host.call("remoteHost.get", { id });
    if (!record) throw new Error(`Remote host not found: ${id}`);

    const started = Date.now();
    const probeCmd =
      'printf \'AGY_OS=%s\\nAGY_VER=%s\\n\' "$(uname -srm 2>/dev/null || echo unknown)" "$(agy --version 2>/dev/null || echo not-found)"';

    try {
      const password = this.resolvePasswordForHost(record);
      const args = buildSshArgs(record, probeCmd, { usePasswordAskpass: Boolean(password) });
      const { stdout } = await runSshCommand(args, 12_000, password);
      const latencyMs = Date.now() - started;
      const { osInfo, agyVersion } = parseProbeOutput(stdout);
      const summary = [
        osInfo ?? "Connected",
        agyVersion ? `agy ${agyVersion}` : "agy CLI not detected",
        `${latencyMs}ms`,
      ].join(" · ");
      const updated = await this.host.call("remoteHost.updateProbe", {
        id,
        ok: true,
        osInfo: osInfo ?? "Connected",
        agyVersion,
      });
      return {
        ok: true,
        latencyMs,
        osInfo,
        agyVersion,
        message: summary,
        host: this.hydrateHost(updated),
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      const msg = err instanceof Error ? err.message : String(err);
      const updated = await this.host.call("remoteHost.updateProbe", {
        id,
        ok: false,
        osInfo: msg.slice(0, 300),
        agyVersion: null,
      });
      return {
        ok: false,
        latencyMs,
        osInfo: null,
        agyVersion: null,
        message: msg,
        host: this.hydrateHost(updated),
      };
    }
  }

  async listRemoteDirs(id: string, remotePath = "~"): Promise<RemoteDirEntry[]> {
    const record = await this.host.call("remoteHost.get", { id });
    if (!record) throw new Error(`Remote host not found: ${id}`);
    const password = this.resolvePasswordForHost(record);
    const target = remotePath.trim() || "~";
    const remoteCmd =
      target === "~" ? 'ls -1ap -- "$HOME"' : `ls -1ap -- ${escapeRemoteShellPath(target)}`;
    const args = buildSshArgs(record, remoteCmd, { usePasswordAskpass: Boolean(password) });
    const { stdout } = await runSshCommand(args, 12_000, password);
    const base = target.endsWith("/") && target.length > 1 ? target.slice(0, -1) : target;

    const entries: RemoteDirEntry[] = [];
    for (const raw of stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line === "./" || line === "../") continue;
      const isDir = line.endsWith("/");
      const name = isDir ? line.slice(0, -1) : line;
      if (!name) continue;
      entries.push({
        name,
        path: base === "/" ? `/${name}` : `${base}/${name}`,
        isDir,
      });
    }
    return entries.sort(
      (a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name),
    );
  }

  async execRemoteCommand(input: {
    hostId: string;
    command: string;
    cwd?: string;
    timeoutMs?: number;
  }): Promise<{ stdout: string; stderr: string }> {
    const record = await this.host.call("remoteHost.get", { id: input.hostId });
    if (!record) throw new Error(`Remote host not found: ${input.hostId}`);
    const cmd = input.command.trim();
    if (!cmd || hasControlChars(cmd)) {
      throw new Error("Remote command must be non-empty without control characters.");
    }
    const password = this.resolvePasswordForHost(record);
    const fullCmd = input.cwd?.trim()
      ? `cd ${escapeRemoteShellPath(input.cwd.trim())} && ${cmd}`
      : cmd;
    const args = buildSshArgs(record, fullCmd, { usePasswordAskpass: Boolean(password) });
    const clampedTimeout = Math.max(1_000, Math.min(60_000, Math.round(input.timeoutMs ?? 20_000)));
    return await runSshCommand(args, clampedTimeout, password);
  }

  async readRemoteFile(input: {
    hostId: string;
    filePath: string;
    maxBytes?: number;
  }): Promise<{ content: string; truncated: boolean }> {
    const maxBytes = Math.max(1_024, Math.min(131_072, Math.round(input.maxBytes ?? 65_536)));
    const escaped = escapeRemoteShellPath(input.filePath);
    const { stdout } = await this.execRemoteCommand({
      hostId: input.hostId,
      command: `head -c ${maxBytes + 1} -- ${escaped}`,
      timeoutMs: 15_000,
    });
    const buf = Buffer.from(stdout, "utf8");
    const truncated = buf.length > maxBytes;
    const content = truncated
      ? buf
          .subarray(0, maxBytes)
          .toString("utf8")
          .replace(/\uFFFD$/, "")
      : stdout;
    return { content, truncated };
  }

  async bindRemoteProject(input: {
    remoteHostId: string;
    remotePath: string;
    name?: string;
  }): Promise<Project> {
    const remoteHost = await this.host.call("remoteHost.get", { id: input.remoteHostId });
    if (!remoteHost) {
      throw new Error(`Remote host not found: ${input.remoteHostId}`);
    }
    const cleanedPath = input.remotePath.trim();
    if (!cleanedPath || hasControlChars(cleanedPath)) {
      throw new Error("Invalid remote workspace path");
    }
    return this.host.call("project.bindRemote", {
      remoteHostId: remoteHost.id,
      remotePath: cleanedPath,
      name: input.name?.trim() || undefined,
    });
  }
}
