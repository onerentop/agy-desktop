import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AutostartStatus } from "@agy-desktop/shared";

export interface ElectronLoginItemApi {
  isPackaged: boolean;
  getLoginItemSettings: (options?: { path?: string; args?: string[] }) => {
    openAtLogin?: boolean;
  };
  setLoginItemSettings: (settings: {
    openAtLogin: boolean;
    path?: string;
    args?: string[];
  }) => void;
}

export function parseHeadlessCliFlag(argv: readonly string[]): boolean {
  return argv.some((arg) => arg === "--headless" || arg === "--daemon");
}

export function buildLinuxSystemdUserUnit(execPath: string, headless: boolean): string {
  const escaped = execPath.replace(/"/g, '\\"');
  const args = headless ? " --headless" : "";
  return [
    "[Unit]",
    "Description=AGY Desktop Headless Daemon",
    "After=network-online.target",
    "",
    "[Service]",
    `ExecStart="${escaped}"${args}`,
    "Restart=on-failure",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export function getLinuxSystemdUnitPath(homeDir = os.homedir()): string {
  return path.join(homeDir, ".config", "systemd", "user", "agy-desktop-daemon.service");
}

export class AutostartService {
  private readonly platform: NodeJS.Platform;
  private readonly execPath: string;
  private readonly homeDir: string;
  private readonly electronApp?: ElectronLoginItemApi;
  private lastHeadlessFlag = true;

  constructor(options?: {
    platform?: NodeJS.Platform;
    execPath?: string;
    homeDir?: string;
    electronApp?: ElectronLoginItemApi;
  }) {
    this.platform = options?.platform ?? process.platform;
    this.execPath = options?.execPath ?? process.execPath;
    this.homeDir = options?.homeDir ?? os.homedir();
    this.electronApp = options?.electronApp;
  }

  getStatus(): AutostartStatus {
    if (this.platform === "linux") {
      const unitPath = getLinuxSystemdUnitPath(this.homeDir);
      const exists = fs.existsSync(unitPath);
      let headless = this.lastHeadlessFlag;
      if (exists) {
        try {
          const content = fs.readFileSync(unitPath, "utf8");
          headless = content.includes("--headless");
        } catch {
          // ignore read failure
        }
      }
      return {
        supported: true,
        enabled: exists,
        headless,
        platform: this.platform,
        unitPath,
      };
    }

    if (this.platform === "win32" || this.platform === "darwin") {
      const appApi = this.electronApp;
      if (!appApi || !appApi.isPackaged) {
        return {
          supported: false,
          enabled: false,
          headless: this.lastHeadlessFlag,
          platform: this.platform,
          reason: "开机自启仅在打包后的安装版中可用（开发模式下自动跳过，避免写入调试进程路径）",
        };
      }
      try {
        const headlessCheck = appApi.getLoginItemSettings({
          path: this.execPath,
          args: ["--headless"],
        });
        const normalCheck = appApi.getLoginItemSettings({
          path: this.execPath,
          args: [],
        });
        const enabled = Boolean(headlessCheck.openAtLogin || normalCheck.openAtLogin);
        return {
          supported: true,
          enabled,
          headless: headlessCheck.openAtLogin ? true : this.lastHeadlessFlag,
          platform: this.platform,
        };
      } catch (err) {
        return {
          supported: false,
          enabled: false,
          headless: this.lastHeadlessFlag,
          platform: this.platform,
          reason: err instanceof Error ? err.message : String(err),
        };
      }
    }

    return {
      supported: false,
      enabled: false,
      headless: this.lastHeadlessFlag,
      platform: this.platform,
      reason: `Unsupported platform: ${this.platform}`,
    };
  }

  setConfig(input: { enabled: boolean; headless?: boolean }): AutostartStatus {
    const enabled = Boolean(input.enabled);
    const headless = input.headless ?? true;
    this.lastHeadlessFlag = headless;

    if (this.platform === "linux") {
      const unitPath = getLinuxSystemdUnitPath(this.homeDir);
      if (enabled) {
        fs.mkdirSync(path.dirname(unitPath), { recursive: true });
        fs.writeFileSync(unitPath, buildLinuxSystemdUserUnit(this.execPath, headless), {
          encoding: "utf8",
          mode: 0o644,
        });
      } else if (fs.existsSync(unitPath)) {
        fs.unlinkSync(unitPath);
      }
      return this.getStatus();
    }

    if (this.platform === "win32" || this.platform === "darwin") {
      const appApi = this.electronApp;
      if (!appApi || !appApi.isPackaged) {
        return this.getStatus();
      }
      appApi.setLoginItemSettings({
        openAtLogin: enabled,
        path: this.execPath,
        args: enabled && headless ? ["--headless"] : [],
      });
      return {
        supported: true,
        enabled,
        headless,
        platform: this.platform,
      };
    }

    return this.getStatus();
  }
}
