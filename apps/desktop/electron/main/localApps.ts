import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LocalAppInfo } from "@agy-desktop/shared";
import { shell } from "electron";

interface ResolvedLocalApp extends LocalAppInfo {
  execPath: string;
  launchKind: "executable" | "shortcut" | "explorer" | "mac-app";
  workspaceArgMode: "positional" | "wt-dir" | "pwsh-dir" | "git-bash-dir" | "explorer" | "none";
}

const CACHE_TTL_MS = 60_000;

export function parseShortcutDisplayName(fileName: string): string {
  return fileName.replace(/\.(lnk|desktop|app)$/i, "").trim();
}

/**
 * Builds a deterministic whitelisted appId for a desktop shortcut display name.
 * Preserves non-ASCII names (e.g. Chinese Windows Start Menu apps) via a stable short SHA-1 hash
 * when the ASCII slug would otherwise be empty.
 */
export function buildShortcutAppId(displayName: string): string {
  const lower = displayName.trim().toLowerCase();
  const slug = lower.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug) {
    return `shortcut:${slug}`;
  }
  const hash = crypto.createHash("sha1").update(lower).digest("hex").slice(0, 10);
  return `shortcut:u-${hash}`;
}

export function buildWorkspaceLaunchArgs(
  mode: ResolvedLocalApp["workspaceArgMode"],
  workspacePath: string,
): string[] {
  switch (mode) {
    case "positional":
      return [workspacePath];
    case "wt-dir":
      return ["-d", workspacePath];
    case "pwsh-dir":
      return [
        "-NoExit",
        "-Command",
        `Set-Location -LiteralPath '${workspacePath.replace(/'/g, "''")}'`,
      ];
    case "git-bash-dir":
      return [`--cd=${workspacePath}`];
    case "explorer":
      return [workspacePath];
    default:
      return [];
  }
}

function firstExistingPath(candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

function findInPath(names: string[]): string | null {
  const pathEnv = process.env.PATH ?? "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return full;
        }
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function probeWindowsApps(): ResolvedLocalApp[] {
  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
  const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const appData = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
  const programData = process.env.ProgramData ?? "C:\\ProgramData";
  const found: ResolvedLocalApp[] = [];

  const register = (
    id: string,
    name: string,
    category: LocalAppInfo["category"],
    execPath: string | null,
    workspaceArgMode: ResolvedLocalApp["workspaceArgMode"],
    launchKind: ResolvedLocalApp["launchKind"] = "executable",
  ) => {
    if (!execPath) return;
    found.push({
      id,
      name,
      category,
      supportsWorkspace: workspaceArgMode !== "none",
      execPath,
      launchKind,
      workspaceArgMode,
    });
  };

  register(
    "vscode",
    "Visual Studio Code",
    "ide",
    firstExistingPath([
      path.join(localAppData, "Programs", "Microsoft VS Code", "Code.exe"),
      path.join(programFiles, "Microsoft VS Code", "Code.exe"),
      findInPath(["code.cmd", "code.exe"]),
    ]),
    "positional",
  );

  register(
    "cursor",
    "Cursor",
    "ide",
    firstExistingPath([
      path.join(localAppData, "Programs", "cursor", "Cursor.exe"),
      path.join(localAppData, "Programs", "Cursor", "Cursor.exe"),
      findInPath(["cursor.cmd", "cursor.exe"]),
    ]),
    "positional",
  );

  register(
    "windsurf",
    "Windsurf",
    "ide",
    firstExistingPath([
      path.join(localAppData, "Programs", "Windsurf", "Windsurf.exe"),
      findInPath(["windsurf.cmd", "windsurf.exe"]),
    ]),
    "positional",
  );

  register(
    "windows-terminal",
    "Windows Terminal",
    "terminal",
    firstExistingPath([
      path.join(localAppData, "Microsoft", "WindowsApps", "wt.exe"),
      findInPath(["wt.exe"]),
    ]),
    "wt-dir",
  );

  register(
    "powershell",
    "PowerShell",
    "terminal",
    firstExistingPath([
      path.join(programFiles, "PowerShell", "7", "pwsh.exe"),
      findInPath(["pwsh.exe", "powershell.exe"]),
    ]),
    "pwsh-dir",
  );

  register(
    "git-bash",
    "Git Bash",
    "terminal",
    firstExistingPath([
      path.join(programFiles, "Git", "git-bash.exe"),
      path.join(programFilesX86, "Git", "git-bash.exe"),
    ]),
    "git-bash-dir",
  );

  register("file-explorer", "File Explorer", "explorer", "explorer.exe", "explorer", "explorer");

  // Scan Start Menu .lnk shortcuts (shallow depth 2, capped at 40 entries) for quick Launcher access
  const seenNames = new Set(found.map((a) => a.name.toLowerCase()));
  const startMenuDirs = [
    path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs"),
    path.join(programData, "Microsoft", "Windows", "Start Menu", "Programs"),
  ];
  let extraCount = 0;
  const scanDir = (dir: string, depth: number) => {
    if (depth > 2 || extraCount >= 40 || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (extraCount >= 40) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full, depth + 1);
      } else if (entry.name.toLowerCase().endsWith(".lnk")) {
        const display = parseShortcutDisplayName(entry.name);
        if (!display || /uninstall|readme|help|manual|website/i.test(display)) continue;
        const lower = display.toLowerCase();
        if (seenNames.has(lower)) continue;
        seenNames.add(lower);
        extraCount += 1;
        found.push({
          id: buildShortcutAppId(display),
          name: display,
          category: "app",
          supportsWorkspace: false,
          execPath: full,
          launchKind: "shortcut",
          workspaceArgMode: "none",
        });
      }
    }
  };
  for (const dir of startMenuDirs) scanDir(dir, 0);

  return found;
}

function probeMacApps(): ResolvedLocalApp[] {
  const found: ResolvedLocalApp[] = [];
  const candidates: Array<{
    id: string;
    name: string;
    category: LocalAppInfo["category"];
    appName: string;
    supportsWorkspace: boolean;
  }> = [
    {
      id: "vscode",
      name: "Visual Studio Code",
      category: "ide",
      appName: "Visual Studio Code.app",
      supportsWorkspace: true,
    },
    {
      id: "cursor",
      name: "Cursor",
      category: "ide",
      appName: "Cursor.app",
      supportsWorkspace: true,
    },
    {
      id: "windsurf",
      name: "Windsurf",
      category: "ide",
      appName: "Windsurf.app",
      supportsWorkspace: true,
    },
    {
      id: "terminal",
      name: "Terminal",
      category: "terminal",
      appName: "Terminal.app",
      supportsWorkspace: true,
    },
    {
      id: "iterm",
      name: "iTerm",
      category: "terminal",
      appName: "iTerm.app",
      supportsWorkspace: true,
    },
  ];
  for (const c of candidates) {
    const p = firstExistingPath([
      path.join("/Applications", c.appName),
      path.join("/System/Applications/Utilities", c.appName),
      path.join(os.homedir(), "Applications", c.appName),
    ]);
    if (p) {
      found.push({
        id: c.id,
        name: c.name,
        category: c.category,
        supportsWorkspace: c.supportsWorkspace,
        execPath: p,
        launchKind: "mac-app",
        workspaceArgMode: c.supportsWorkspace ? "positional" : "none",
      });
    }
  }
  found.push({
    id: "finder",
    name: "Finder",
    category: "explorer",
    supportsWorkspace: true,
    execPath: "Finder",
    launchKind: "explorer",
    workspaceArgMode: "explorer",
  });
  return found;
}

function probeLinuxApps(): ResolvedLocalApp[] {
  const found: ResolvedLocalApp[] = [];
  const check = (
    id: string,
    name: string,
    category: LocalAppInfo["category"],
    bins: string[],
    mode: ResolvedLocalApp["workspaceArgMode"],
  ) => {
    const bin = findInPath(bins);
    if (!bin) return;
    found.push({
      id,
      name,
      category,
      supportsWorkspace: mode !== "none",
      execPath: bin,
      launchKind: "executable",
      workspaceArgMode: mode,
    });
  };
  check("vscode", "Visual Studio Code", "ide", ["code"], "positional");
  check("cursor", "Cursor", "ide", ["cursor"], "positional");
  check("windsurf", "Windsurf", "ide", ["windsurf"], "positional");
  check("terminal", "Terminal", "terminal", ["gnome-terminal", "konsole", "xterm"], "none");
  check("file-manager", "File Manager", "explorer", ["xdg-open"], "explorer");
  return found;
}

export class LocalAppsService {
  private registry = new Map<string, ResolvedLocalApp>();
  private lastScanAt = 0;
  private readonly customProbe?: () => ResolvedLocalApp[];

  constructor(opts?: { customProbe?: () => ResolvedLocalApp[] }) {
    this.customProbe = opts?.customProbe;
  }

  private ensureFresh(forceRefresh = false): void {
    const now = Date.now();
    if (!forceRefresh && this.registry.size > 0 && now - this.lastScanAt < CACHE_TTL_MS) {
      return;
    }
    const items = this.customProbe
      ? this.customProbe()
      : process.platform === "win32"
        ? probeWindowsApps()
        : process.platform === "darwin"
          ? probeMacApps()
          : probeLinuxApps();
    this.registry.clear();
    for (const item of items) {
      this.registry.set(item.id, item);
    }
    this.lastScanAt = now;
  }

  listApps(forceRefresh = false): LocalAppInfo[] {
    this.ensureFresh(forceRefresh);
    return [...this.registry.values()].map(({ id, name, category, supportsWorkspace }) => ({
      id,
      name,
      category,
      supportsWorkspace,
    }));
  }

  resolveWhitelistedApp(appId: string): ResolvedLocalApp {
    this.ensureFresh(false);
    const entry = this.registry.get(appId);
    if (!entry) {
      throw new Error(`Application "${appId}" is not in the detected local apps whitelist.`);
    }
    return entry;
  }

  async openWorkspace(appId: string, workspacePath: string): Promise<void> {
    const app = this.resolveWhitelistedApp(appId);
    const targetDir = path.resolve(workspacePath);
    if (!fs.existsSync(targetDir)) {
      throw new Error(`Workspace folder does not exist: ${targetDir}`);
    }

    if (app.launchKind === "explorer") {
      await shell.openPath(targetDir);
      return;
    }
    if (app.launchKind === "mac-app") {
      const child = spawn("open", ["-a", app.execPath, targetDir], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return;
    }
    const args = buildWorkspaceLaunchArgs(app.workspaceArgMode, targetDir);
    const child = spawn(app.execPath, args, {
      cwd: targetDir,
      detached: true,
      stdio: "ignore",
      windowsHide: false,
      shell: process.platform === "win32" && app.execPath.toLowerCase().endsWith(".cmd"),
    });
    child.unref();
  }

  async launchApp(appId: string): Promise<void> {
    const app = this.resolveWhitelistedApp(appId);
    if (app.launchKind === "shortcut") {
      await shell.openPath(app.execPath);
      return;
    }
    if (app.launchKind === "explorer") {
      await shell.openPath(os.homedir());
      return;
    }
    if (app.launchKind === "mac-app") {
      const child = spawn("open", ["-a", app.execPath], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return;
    }
    const child = spawn(app.execPath, [], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
      shell: process.platform === "win32" && app.execPath.toLowerCase().endsWith(".cmd"),
    });
    child.unref();
  }
}
