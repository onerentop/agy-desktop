import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { materializeBackendShadowHome, resolveBackendSpawnSpec } from "../src/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Shadow Home isolation (CodexHomeLayout-inspired)", () => {
  it("mirrors only whitelisted config/skills for codex and never copies credentials or history", () => {
    const fakeHome = makeTempDir("agy-shadow-home-");
    const profilesRoot = makeTempDir("agy-shadow-profiles-");

    const codexSrc = path.join(fakeHome, ".codex");
    fs.mkdirSync(path.join(codexSrc, "skills", "my-skill"), { recursive: true });
    fs.mkdirSync(path.join(codexSrc, "sessions"), { recursive: true });
    fs.writeFileSync(path.join(codexSrc, "AGENTS.md"), "# Global Agents\n", "utf8");
    fs.writeFileSync(path.join(codexSrc, "config.toml"), 'model = "gpt-5"\n', "utf8");
    fs.writeFileSync(path.join(codexSrc, "skills", "my-skill", "SKILL.md"), "# Skill\n", "utf8");
    // Sensitive files that MUST NOT be copied
    fs.writeFileSync(path.join(codexSrc, "auth.json"), '{"token":"secret"}\n', "utf8");
    fs.writeFileSync(path.join(codexSrc, ".credentials.json"), '{"secret":1}\n', "utf8");
    fs.writeFileSync(path.join(codexSrc, "history.jsonl"), '{"msg":1}\n', "utf8");
    fs.writeFileSync(path.join(codexSrc, "sessions", "s1.jsonl"), "secret", "utf8");

    const res = materializeBackendShadowHome({
      backendId: "codex-work-2",
      kind: "codex",
      baseProfilesRoot: profilesRoot,
      mirrorSharedConfig: true,
      sourceHomeDir: fakeHome,
    });

    expect(res.envOverrides).toEqual({ CODEX_HOME: res.shadowDir });
    expect(res.authCommandHint).toBe("codex login");
    expect(res.mirroredEntries).toEqual(
      expect.arrayContaining(["AGENTS.md", "config.toml", "skills"]),
    );

    expect(fs.existsSync(path.join(res.shadowDir, "AGENTS.md"))).toBe(true);
    expect(fs.existsSync(path.join(res.shadowDir, "config.toml"))).toBe(true);
    expect(fs.existsSync(path.join(res.shadowDir, "skills", "my-skill", "SKILL.md"))).toBe(true);

    // Credentials and session history must never exist in shadow dir
    expect(fs.existsSync(path.join(res.shadowDir, "auth.json"))).toBe(false);
    expect(fs.existsSync(path.join(res.shadowDir, ".credentials.json"))).toBe(false);
    expect(fs.existsSync(path.join(res.shadowDir, "history.jsonl"))).toBe(false);
    expect(fs.existsSync(path.join(res.shadowDir, "sessions"))).toBe(false);
  });

  it("injects CLAUDE_CONFIG_DIR for claude-code and XDG dirs for opencode", () => {
    const fakeHome = makeTempDir("agy-claude-home-");
    const profilesRoot = makeTempDir("agy-claude-profiles-");

    const claudeSrc = path.join(fakeHome, ".claude");
    fs.mkdirSync(claudeSrc, { recursive: true });
    fs.writeFileSync(path.join(claudeSrc, "CLAUDE.md"), "# Rules", "utf8");
    fs.writeFileSync(path.join(claudeSrc, ".credentials.json"), '{"oauth":"nope"}', "utf8");

    const claudeRes = materializeBackendShadowHome({
      backendId: "claude-personal",
      kind: "claude-code",
      baseProfilesRoot: profilesRoot,
      sourceHomeDir: fakeHome,
    });
    expect(claudeRes.envOverrides).toEqual({ CLAUDE_CONFIG_DIR: claudeRes.shadowDir });
    expect(claudeRes.authCommandHint).toBe("claude auth login");
    expect(fs.existsSync(path.join(claudeRes.shadowDir, "CLAUDE.md"))).toBe(true);
    expect(fs.existsSync(path.join(claudeRes.shadowDir, ".credentials.json"))).toBe(false);

    const openRes = materializeBackendShadowHome({
      backendId: "opencode-alt",
      kind: "opencode",
      baseProfilesRoot: profilesRoot,
      mirrorSharedConfig: false,
    });
    expect(openRes.envOverrides.XDG_CONFIG_HOME).toBe(path.join(openRes.shadowDir, "config"));
    expect(openRes.envOverrides.XDG_DATA_HOME).toBe(path.join(openRes.shadowDir, "data"));
  });

  it("blocks UNC paths and control characters in shadowHomeDir", () => {
    const profilesRoot = makeTempDir("agy-unc-profiles-");
    expect(() =>
      materializeBackendShadowHome({
        backendId: "codex-2",
        kind: "codex",
        baseProfilesRoot: profilesRoot,
        customShadowDir: "\\\\evil-host\\share\\codex",
      }),
    ).toThrow(/UNC/);
    expect(() =>
      materializeBackendShadowHome({
        backendId: "codex-2",
        kind: "codex",
        baseProfilesRoot: profilesRoot,
        customShadowDir: "C:\\temp\\bad\ndir",
      }),
    ).toThrow(/控制字符/);
  });

  it("wires isolationMode='shadow' into resolveBackendSpawnSpec", () => {
    const profilesRoot = makeTempDir("agy-spawn-profiles-");
    const fakeBinDir = makeTempDir("agy-fake-bin-");
    const fakeExe = path.join(
      fakeBinDir,
      process.platform === "win32" ? "fake-codex.cmd" : "fake-codex",
    );
    fs.writeFileSync(fakeExe, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n", {
      mode: 0o755,
    });

    const spec = resolveBackendSpawnSpec(
      {
        id: "codex-acct-2",
        kind: "codex",
        label: "Codex Account 2",
        enabled: true,
        command: fakeExe,
        args: [],
        env: {},
        isolationMode: "shadow",
        mirrorSharedConfig: false,
      },
      { profilesRootDir: profilesRoot },
    );

    expect(spec.env.CODEX_HOME).toBe(path.join(profilesRoot, "codex-acct-2"));
    expect(spec.env.CODEX_HOME ? fs.existsSync(spec.env.CODEX_HOME) : false).toBe(true);
  });
});
