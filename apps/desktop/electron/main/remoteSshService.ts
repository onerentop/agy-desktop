import { execFile } from "node:child_process";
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
  return `'${trimmed.replace(/'/g, "'\\''")}'`;
}

export function buildSshArgs(
  host: Pick<RemoteHost, "host" | "port" | "username" | "authKind" | "identityFile">,
  remoteCommand: string,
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

  const args: string[] = [
    "-o",
    "BatchMode=yes",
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

function runSshCommand(
  args: string[],
  timeoutMs = 12_000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      "ssh",
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr.trim() || err.message;
          reject(new Error(detail));
          return;
        }
        resolve({ stdout, stderr });
      },
    );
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
    if (input.password?.trim()) {
      this.secrets.set(`${SSH_PASSWORD_SECRET_PREFIX}${created.id}`, input.password.trim());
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
    } else if (input.password?.trim()) {
      this.secrets.set(`${SSH_PASSWORD_SECRET_PREFIX}${input.id}`, input.password.trim());
    }
    return this.hydrateHost(updated);
  }

  async deleteHost(id: string): Promise<void> {
    this.secrets.delete(`${SSH_PASSWORD_SECRET_PREFIX}${id}`);
    await this.host.call("remoteHost.delete", { id });
  }

  async probeHost(id: string): Promise<RemoteProbeResult> {
    const record = await this.host.call("remoteHost.get", { id });
    if (!record) throw new Error(`Remote host not found: ${id}`);

    const started = Date.now();
    const probeCmd =
      'printf \'AGY_OS=%s\\nAGY_VER=%s\\n\' "$(uname -srm 2>/dev/null || echo unknown)" "$(agy --version 2>/dev/null || echo not-found)"';
    const args = buildSshArgs(record, probeCmd);

    try {
      const { stdout } = await runSshCommand(args, 12_000);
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
    const target = remotePath.trim() || "~";
    const remoteCmd =
      target === "~" ? 'ls -1ap -- "$HOME"' : `ls -1ap -- ${escapeRemoteShellPath(target)}`;
    const args = buildSshArgs(record, remoteCmd);
    const { stdout } = await runSshCommand(args, 12_000);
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
