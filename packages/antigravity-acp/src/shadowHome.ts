import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentBackendKind } from "@agy-desktop/shared";

const CONTROL_CHAR_RE = /[\0\r\n]/;
const UNC_PATH_RE = /^(\\\\|\/\/)/;

/**
 * Runtime overlay config for OpenCode ACP (`OPENCODE_CONFIG_CONTENT`) that delegates shell
 * execution, file edits, and external directory access back to AGY Desktop's ACP
 * `session/request_permission` engine without overwriting the user's `opencode.json` providers.
 */
export const OPENCODE_HOST_PERMISSION_CONFIG_JSON = JSON.stringify({
  permission: {
    bash: "ask",
    edit: "ask",
    external_directory: "ask",
  },
});

export interface MaterializeBackendShadowHomeOptions {
  backendId: string;
  kind: AgentBackendKind;
  baseProfilesRoot: string;
  customShadowDir?: string | null;
  mirrorSharedConfig?: boolean;
  sourceHomeDir?: string;
}

export interface MaterializeBackendShadowHomeResult {
  shadowDir: string;
  envOverrides: Record<string, string>;
  mirroredEntries: string[];
  authCommandHint: string;
}

interface ShadowKindPolicy {
  defaultSourceSubdir: string;
  targetSubdir?: string;
  whitelist: readonly string[];
  authCommandHint: string;
}

const SHADOW_POLICIES: Record<AgentBackendKind, ShadowKindPolicy> = {
  antigravity: {
    defaultSourceSubdir: ".gemini",
    whitelist: [],
    authCommandHint: "agy login",
  },
  codex: {
    defaultSourceSubdir: ".codex",
    whitelist: ["instructions.md", "AGENTS.md", "skills", "prompts", "config.toml"],
    authCommandHint: "codex login",
  },
  "claude-code": {
    defaultSourceSubdir: ".claude",
    whitelist: ["CLAUDE.md", "commands", "skills", "agents", "settings.json"],
    authCommandHint: "claude auth login",
  },
  "gemini-cli": {
    defaultSourceSubdir: ".gemini",
    targetSubdir: ".gemini",
    whitelist: ["GEMINI.md", "skills", "commands"],
    authCommandHint: "gemini",
  },
  opencode: {
    defaultSourceSubdir: path.join(".config", "opencode"),
    targetSubdir: path.join("config", "opencode"),
    whitelist: ["opencode.json", "opencode.jsonc", "AGENTS.md", "agents", "commands", "skills"],
    authCommandHint: "opencode auth login",
  },
  copilot: {
    defaultSourceSubdir: ".copilot",
    whitelist: ["mcp-config.json", "instructions.md"],
    authCommandHint: "copilot login",
  },
  cursor: {
    defaultSourceSubdir: ".cursor",
    whitelist: ["rules", "mcp.json"],
    authCommandHint: "cursor-agent login",
  },
  kiro: {
    defaultSourceSubdir: ".kiro",
    whitelist: ["steering", "skills"],
    authCommandHint: "kiro-cli login",
  },
  "custom-acp": {
    defaultSourceSubdir: ".config",
    whitelist: [],
    authCommandHint: "",
  },
};

function safeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "backend";
}

function validateShadowDirPath(rawPath: string, label: string): string {
  if (CONTROL_CHAR_RE.test(rawPath)) {
    throw new Error(`${label} 包含非法控制字符`);
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error(`${label} 不能为空`);
  }
  if (UNC_PATH_RE.test(trimmed)) {
    throw new Error(`出于安全限制，不允许使用 UNC 网络路径作为 ${label}: ${trimmed}`);
  }
  return path.resolve(trimmed);
}

function isWithinDirectory(candidateRealPath: string, rootRealPath: string): boolean {
  const rel = path.relative(rootRealPath, candidateRealPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function copyDirectoryShallow(srcDir: string, destDir: string, rootRealPath: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcEntry = path.join(srcDir, entry.name);
    const destEntry = path.join(destDir, entry.name);
    let realEntry: string;
    try {
      realEntry = fs.realpathSync(srcEntry);
    } catch {
      continue;
    }
    if (!isWithinDirectory(realEntry, rootRealPath)) {
      continue;
    }
    const stat = fs.statSync(realEntry);
    if (stat.isDirectory()) {
      copyDirectoryShallow(realEntry, destEntry, rootRealPath);
    } else if (stat.isFile() && !fs.existsSync(destEntry)) {
      fs.copyFileSync(realEntry, destEntry);
    }
  }
}

export function resolveBackendAuthCommandHint(kind: AgentBackendKind): string {
  return SHADOW_POLICIES[kind]?.authCommandHint ?? "";
}

/**
 * Materializes an isolated Shadow Home directory for third-party CLI backends
 * (modeled after T3 Code's `CodexHomeLayout`), mirroring only safe shared
 * configuration/skills while never copying credential or session-history files.
 */
export function materializeBackendShadowHome(
  options: MaterializeBackendShadowHomeOptions,
): MaterializeBackendShadowHomeResult {
  const validatedRoot = validateShadowDirPath(options.baseProfilesRoot, "baseProfilesRoot");
  const shadowDir = options.customShadowDir?.trim()
    ? validateShadowDirPath(options.customShadowDir, "shadowHomeDir")
    : path.join(validatedRoot, safeSlug(options.backendId));

  fs.mkdirSync(shadowDir, { recursive: true });

  let envOverrides: Record<string, string>;
  if (options.kind === "codex") {
    envOverrides = { CODEX_HOME: shadowDir };
  } else if (options.kind === "claude-code") {
    envOverrides = { CLAUDE_CONFIG_DIR: shadowDir };
  } else if (options.kind === "gemini-cli") {
    fs.mkdirSync(path.join(shadowDir, ".gemini"), { recursive: true });
    envOverrides = { GEMINI_CLI_HOME: shadowDir };
  } else if (options.kind === "cursor") {
    envOverrides = { CURSOR_CONFIG_DIR: shadowDir };
  } else if (options.kind === "copilot") {
    const xdgConfig = path.join(shadowDir, "config");
    const xdgState = path.join(shadowDir, "state");
    fs.mkdirSync(xdgConfig, { recursive: true });
    fs.mkdirSync(xdgState, { recursive: true });
    envOverrides = {
      COPILOT_HOME: shadowDir,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_STATE_HOME: xdgState,
    };
  } else if (options.kind === "kiro") {
    const xdgConfig = path.join(shadowDir, "config");
    const xdgData = path.join(shadowDir, "data");
    fs.mkdirSync(xdgConfig, { recursive: true });
    fs.mkdirSync(xdgData, { recursive: true });
    envOverrides = {
      KIRO_HOME: shadowDir,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
    };
  } else if (options.kind === "opencode") {
    const xdgConfig = path.join(shadowDir, "config");
    const xdgData = path.join(shadowDir, "data");
    const xdgState = path.join(shadowDir, "state");
    const opencodeConfigDir = path.join(xdgConfig, "opencode");
    fs.mkdirSync(opencodeConfigDir, { recursive: true });
    fs.mkdirSync(xdgData, { recursive: true });
    fs.mkdirSync(xdgState, { recursive: true });
    envOverrides = {
      OPENCODE_CONFIG_DIR: opencodeConfigDir,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
      XDG_STATE_HOME: xdgState,
      OPENCODE_CONFIG_CONTENT: OPENCODE_HOST_PERMISSION_CONFIG_JSON,
    };
  } else if (options.kind === "custom-acp") {
    const xdgConfig = path.join(shadowDir, "config");
    const xdgData = path.join(shadowDir, "data");
    const xdgState = path.join(shadowDir, "state");
    fs.mkdirSync(xdgConfig, { recursive: true });
    fs.mkdirSync(xdgData, { recursive: true });
    fs.mkdirSync(xdgState, { recursive: true });
    envOverrides = {
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
      XDG_STATE_HOME: xdgState,
    };
  } else {
    envOverrides = {};
  }

  const policy = SHADOW_POLICIES[options.kind];
  const mirroredEntries: string[] = [];

  if (options.mirrorSharedConfig !== false && policy.whitelist.length > 0) {
    const homeBase = options.sourceHomeDir?.trim()
      ? path.resolve(options.sourceHomeDir)
      : os.homedir();
    const sourceDir = path.join(homeBase, policy.defaultSourceSubdir);
    if (fs.existsSync(sourceDir)) {
      let sourceRealDir: string;
      try {
        sourceRealDir = fs.realpathSync(sourceDir);
      } catch {
        sourceRealDir = "";
      }
      if (sourceRealDir) {
        const destBaseDir = policy.targetSubdir
          ? path.join(shadowDir, policy.targetSubdir)
          : shadowDir;
        fs.mkdirSync(destBaseDir, { recursive: true });
        for (const name of policy.whitelist) {
          const srcItem = path.join(sourceDir, name);
          const destItem = path.join(destBaseDir, name);
          if (fs.existsSync(destItem) || !fs.existsSync(srcItem)) {
            continue;
          }
          let realItem: string;
          try {
            realItem = fs.realpathSync(srcItem);
          } catch {
            continue;
          }
          if (!isWithinDirectory(realItem, sourceRealDir)) {
            continue;
          }
          let stat: fs.Stats;
          try {
            stat = fs.statSync(realItem);
          } catch {
            continue;
          }
          if (stat.isDirectory()) {
            try {
              const linkType = process.platform === "win32" ? "junction" : "dir";
              fs.symlinkSync(realItem, destItem, linkType);
              mirroredEntries.push(name);
            } catch {
              copyDirectoryShallow(realItem, destItem, sourceRealDir);
              mirroredEntries.push(name);
            }
          } else if (stat.isFile()) {
            fs.copyFileSync(realItem, destItem);
            mirroredEntries.push(name);
          }
        }
      }
    }
  }

  return {
    shadowDir,
    envOverrides,
    mirroredEntries,
    authCommandHint: policy.authCommandHint,
  };
}
