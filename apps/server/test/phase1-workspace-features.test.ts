import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractLocalDevServerUrls, formatTerminalCommandLine } from "../src/terminalService.ts";
import {
  collectWorktreeIncludeFiles,
  matchWorktreeIncludePath,
  parseWorktreeIncludeRules,
  runWorktreeTeardown,
} from "../src/worktreeSetupService.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures on Windows locks
    }
  }
});

describe("Phase 1 — .worktreeinclude & teardown hooks", () => {
  it("parses rules with comments, negation, and blocks .git / node_modules", () => {
    const rules = parseWorktreeIncludeRules(`
      # Local secrets
      .env*
      !.env.example
      config/local/
      node_modules/**
    `);
    expect(matchWorktreeIncludePath(".env.local", rules)).toBe(true);
    expect(matchWorktreeIncludePath(".env.example", rules)).toBe(false);
    expect(matchWorktreeIncludePath("config/local/dev.json", rules)).toBe(true);
    expect(matchWorktreeIncludePath("node_modules/pkg/index.js", rules)).toBe(false);
    expect(matchWorktreeIncludePath(".git/config", rules)).toBe(false);
  });

  it("collects only files that are BOTH gitignored and matched by .worktreeinclude", () => {
    const repoDir = makeTempDir("agy-wt-include-");
    execFileSync("git", ["init", "-q"], { cwd: repoDir });
    fs.writeFileSync(
      path.join(repoDir, ".gitignore"),
      ".env.local\nsecrets/\nnode_modules/\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(repoDir, ".worktreeinclude"),
      ".env*\nsecrets/\nnode_modules/\nREADME.md\n",
      "utf8",
    );
    fs.writeFileSync(path.join(repoDir, ".env.local"), "API_KEY=123\n", "utf8");
    fs.mkdirSync(path.join(repoDir, "secrets"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "secrets", "dev.pem"), "cert", "utf8");
    fs.mkdirSync(path.join(repoDir, "node_modules", "foo"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "node_modules", "foo", "index.js"), "x", "utf8");
    // README.md is NOT gitignored -> must not be selected by .worktreeinclude
    fs.writeFileSync(path.join(repoDir, "README.md"), "# hello\n", "utf8");

    const collected = collectWorktreeIncludeFiles(repoDir);
    expect(collected.files).toEqual([".env.local", "secrets/dev.pem"]);
    expect(collected.warnings).toEqual([]);
  });

  it("blocks untrusted teardown scripts and runs trusted teardown commands", async () => {
    const projectDir = makeTempDir("agy-wt-teardown-proj-");
    const wtDir = makeTempDir("agy-wt-teardown-wt-");
    fs.mkdirSync(path.join(projectDir, ".agy"), { recursive: true });
    const markerFile = path.join(wtDir, "teardown-ran.txt");
    const cmd = `node -e "require('node:fs').writeFileSync('teardown-ran.txt', 'ok')"`;
    fs.writeFileSync(
      path.join(projectDir, ".agy", "worktree-setup.json"),
      JSON.stringify({ teardown: [cmd] }),
      "utf8",
    );

    const blocked = await runWorktreeTeardown({
      projectPath: projectDir,
      worktreePath: wtDir,
      isConfigTrusted: () => false,
    });
    expect(blocked.ran).toBe(false);
    expect(blocked.blockedUntrusted).toBe(true);
    expect(fs.existsSync(markerFile)).toBe(false);

    const ok = await runWorktreeTeardown({
      projectPath: projectDir,
      worktreePath: wtDir,
      isConfigTrusted: () => true,
    });
    expect(ok.ran).toBe(true);
    expect(ok.errors).toEqual([]);
    expect(ok.commands).toHaveLength(1);
    expect(ok.commands[0]?.ok).toBe(true);
    expect(fs.readFileSync(markerFile, "utf8")).toBe("ok");
  });
});

describe("Phase 1 — Terminal local dev server port extraction", () => {
  it("strips ANSI escape sequences and normalizes localhost/0.0.0.0 URLs with valid ports", () => {
    const chunk = [
      "\x1b[32m  ➜  Local:   \x1b[36mhttp://localhost:5173/\x1b[0m",
      "\x1b[32m  ➜  Network: http://0.0.0.0:3000/app?x=1\x1b[0m",
      "Ignoring privileged port http://127.0.0.1:80/test and external https://example.com:8443/",
      "Duplicate port http://127.0.0.1:5173/other",
    ].join("\n");

    const ports = extractLocalDevServerUrls(chunk);
    expect(ports).toEqual([
      { port: 5173, url: "http://127.0.0.1:5173/" },
      { port: 3000, url: "http://127.0.0.1:3000/app?x=1" },
    ]);
  });

  it("uses CR (\\r) for native PTY command submit and LF (\\n) for pipe fallback", () => {
    expect(formatTerminalCommandLine("echo HELLO", true)).toBe("echo HELLO\r");
    expect(formatTerminalCommandLine("echo HELLO\n", true)).toBe("echo HELLO\r");
    expect(formatTerminalCommandLine("echo HELLO\r\n", true)).toBe("echo HELLO\r");
    expect(formatTerminalCommandLine("echo HELLO", false)).toBe("echo HELLO\n");
    expect(formatTerminalCommandLine("echo HELLO\r\n", false)).toBe("echo HELLO\n");
  });
});
