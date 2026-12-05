import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  doesHookMatch,
  loadLifecycleHooks,
  runLifecycleHooks,
} from "../../server/src/lifecycleHooksService.ts";
import { killProcessTree } from "../../server/src/processTree.ts";
import {
  loadWorktreeSetupConfig,
  runWorktreeSetup,
} from "../../server/src/worktreeSetupService.ts";
import {
  formatHunkRevertPrompt,
  formatInlineReviewPrompt,
  parseUnifiedDiff,
} from "../../web/src/features/work-panel/diffReviewUtils.ts";
import {
  formatConsoleErrorsPrompt,
  formatPickedElementPrompt,
} from "../../web/src/features/work-panel/previewPromptUtils.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("P0/P1 Competitive Features — Diff Review, Preview Picker/Console, Hooks & Worktree Setup", () => {
  it("parses unified diff hunks with exact old/new line numbers and formats inline review + hunk revert prompts", () => {
    const sampleDiff = [
      "diff --git a/src/app.ts b/src/app.ts",
      "index 111..222 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -10,4 +10,5 @@ function demo() {",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = a + b;",
      " return c;",
    ].join("\n");

    const parsed = parseUnifiedDiff(sampleDiff);
    expect(parsed.fileHeaders).toHaveLength(4);
    expect(parsed.hunks).toHaveLength(1);
    const hunk = parsed.hunks[0];
    expect(hunk?.addCount).toBe(2);
    expect(hunk?.delCount).toBe(1);
    expect(hunk?.lines.map((l) => [l.kind, l.oldLineNo, l.newLineNo])).toEqual([
      ["context", 10, 10],
      ["del", 11, null],
      ["add", null, 11],
      ["add", null, 12],
      ["context", 12, 13],
    ]);

    const prompt = formatInlineReviewPrompt([
      {
        id: "c1",
        relPath: "src/app.ts",
        lineNo: 12,
        side: "new",
        codeLine: "const c = a + b;",
        comment: "Guard against NaN input",
      },
    ]);
    expect(prompt).toContain("`src/app.ts:L12`");
    expect(prompt).toContain("const c = a + b;");
    expect(prompt).toContain("Guard against NaN input");

    if (hunk) {
      const revert = formatHunkRevertPrompt("src/app.ts", hunk);
      expect(revert).toContain("src/app.ts");
      expect(revert).toContain("@@ -10,4 +10,5 @@");
    }
  });

  it("formats visually picked Preview elements and captured console errors into structured prompts", () => {
    const pickedPrompt = formatPickedElementPrompt({
      tabId: "t1",
      url: "http://localhost:5173/dashboard",
      title: "Dashboard",
      selector: "button.btn-primary",
      tag: "button",
      classes: ["btn-primary"],
      text: "Save",
      rect: { x: 24, y: 80, width: 120, height: 36 },
      styles: { display: "inline-flex", color: "rgb(255, 255, 255)", margin: "0px" },
      outerHtmlSnippet: '<button class="btn-primary">Save</button>',
    });
    expect(pickedPrompt).toContain("button.btn-primary");
    expect(pickedPrompt).toContain("120×36px");
    expect(pickedPrompt).toContain("display: inline-flex");
    expect(pickedPrompt).not.toContain("margin: 0px");

    const consolePrompt = formatConsoleErrorsPrompt("http://localhost:5173", [
      { id: "1", level: "warn", message: "Deprecated prop", timestamp: 1 },
      {
        id: "2",
        level: "error",
        message: "TypeError: Cannot read properties of undefined",
        sourceId: "App.tsx",
        line: 42,
        timestamp: 2,
      },
    ]);
    expect(consolePrompt).toContain("[ERROR] TypeError: Cannot read properties of undefined");
    expect(consolePrompt).toContain("(App.tsx:42)");
    // Prioritizes errors over warnings when errors exist
    expect(consolePrompt).not.toContain("Deprecated prop");
  });

  it("loads and executes deterministic lifecycle hooks with stdin JSON and exit-code-2 hard blocking", async () => {
    const projectDir = makeTempDir("agy-hooks-proj-");
    const agyDir = path.join(projectDir, ".agy");
    fs.mkdirSync(agyDir, { recursive: true });
    fs.writeFileSync(
      path.join(agyDir, "hooks.json"),
      JSON.stringify({
        hooks: [
          {
            id: "block-env-edit",
            event: "PreToolUse",
            matcher: "edit|write",
            command:
              "node -e \"const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if((d.toolTitle||'').includes('.env')){console.error('Protected .env file'); process.exit(2);}\"",
          },
          {
            id: "disabled-rule",
            event: "PreToolUse",
            command: 'node -e "process.exit(2)"',
            enabled: false,
          },
        ],
      }),
      "utf8",
    );

    // Untrusted project hooks are skipped by default (RCE guard)
    const untrustedRules = loadLifecycleHooks(projectDir, {
      globalHooksPath: path.join(projectDir, "nonexistent-global-hooks.json"),
    });
    expect(untrustedRules).toHaveLength(0);

    // Explicitly trusted project hooks load normally
    const rules = loadLifecycleHooks(projectDir, {
      globalHooksPath: path.join(projectDir, "nonexistent-global-hooks.json"),
      allowUntrustedProjectHooks: true,
    });
    expect(rules).toHaveLength(1);
    const rule0 = rules[0];
    expect(rule0).toBeDefined();
    if (!rule0) return;
    expect(
      doesHookMatch(rule0, {
        event: "PreToolUse",
        sessionId: "s1",
        projectPath: projectDir,
        toolKind: "read",
        toolTitle: "Read .env",
      }),
    ).toBe(false);
    expect(
      doesHookMatch(rule0, {
        event: "PreToolUse",
        sessionId: "s1",
        projectPath: projectDir,
        toolKind: "edit",
        toolTitle: "Edit .env",
      }),
    ).toBe(true);

    // Allowed edit to normal file
    const allowed = await runLifecycleHooks(
      {
        event: "PreToolUse",
        sessionId: "s1",
        projectPath: projectDir,
        toolKind: "edit",
        toolTitle: "Edit src/index.ts",
      },
      { rules },
    );
    expect(allowed.blocked).toBe(false);

    // Hard blocked edit to .env with exit code 2 + stderr reason
    const blocked = await runLifecycleHooks(
      {
        event: "PreToolUse",
        sessionId: "s1",
        projectPath: projectDir,
        toolKind: "edit",
        toolTitle: "Edit .env",
      },
      { rules },
    );
    expect(blocked.blocked).toBe(true);
    expect(blocked.reason).toContain("Protected .env file");
  });

  it("loads .cursor/worktrees.json and .agy/worktree-setup.json, copies safe files, blocks traversal, and runs setup commands", async () => {
    const rootDir = makeTempDir("agy-wt-root-");
    const wtDir = makeTempDir("agy-wt-child-");

    fs.writeFileSync(path.join(rootDir, ".env.local"), "API_URL=http://localhost:3000\n", "utf8");
    fs.mkdirSync(path.join(rootDir, ".cursor"), { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, ".cursor", "worktrees.json"),
      JSON.stringify({
        copyFiles: [".env.local", "../escape.txt"],
        "setup-worktree": [
          "node -e \"require('fs').writeFileSync('setup-marker.txt', process.env.WORKTREE_BRANCH || 'ok')\"",
        ],
      }),
      "utf8",
    );

    const loaded = loadWorktreeSetupConfig(rootDir);
    expect(loaded.configSource).toBe(".cursor/worktrees.json");
    expect(loaded.copyFiles).toEqual([".env.local", "../escape.txt"]);

    // Untrusted repo-defined worktree setup is blocked by default
    const blockedRes = await runWorktreeSetup({
      projectPath: rootDir,
      worktreePath: wtDir,
      branch: "agent/test-branch",
    });
    expect(blockedRes.ran).toBe(false);
    expect(blockedRes.blockedUntrusted).toBe(true);

    const res = await runWorktreeSetup({
      projectPath: rootDir,
      worktreePath: wtDir,
      branch: "agent/test-branch",
      allowUntrustedConfig: true,
    });

    expect(res.ran).toBe(true);
    expect(res.copiedFiles).toEqual([".env.local"]);
    expect(fs.readFileSync(path.join(wtDir, ".env.local"), "utf8")).toContain("localhost:3000");
    expect(fs.readFileSync(path.join(wtDir, "setup-marker.txt"), "utf8")).toBe("agent/test-branch");
    expect(res.errors.some((e) => e.includes("path traversal"))).toBe(true);
  });

  it("enforces failClosed on PreToolUse hook errors and timeouts while keeping default fail-open compatibility", async () => {
    const projectDir = makeTempDir("agy-hooks-failclosed-");
    const agyDir = path.join(projectDir, ".agy");
    fs.mkdirSync(agyDir, { recursive: true });
    fs.writeFileSync(
      path.join(agyDir, "hooks.json"),
      JSON.stringify({
        hooks: [
          {
            id: "strict-check",
            event: "PreToolUse",
            command: "node -e \"console.error('scanner crashed'); process.exit(1)\"",
            failClosed: true,
          },
          {
            id: "lenient-check",
            event: "PreToolUse",
            command: 'node -e "process.exit(1)"',
          },
        ],
      }),
      "utf8",
    );

    const parsedRules = loadLifecycleHooks(projectDir, {
      globalHooksPath: path.join(projectDir, "no-global-hooks.json"),
      allowUntrustedProjectHooks: true,
    });
    expect(parsedRules).toHaveLength(2);
    expect(parsedRules[0]?.failClosed).toBe(true);
    expect(parsedRules[1]?.failClosed).toBeUndefined();

    // 1. Default (failClosed unset) remains fail-open on exit code 1
    const lenientRes = await runLifecycleHooks(
      {
        event: "PreToolUse",
        sessionId: "s-lenient",
        projectPath: projectDir,
        toolKind: "execute",
        toolTitle: "run_command",
      },
      { rules: parsedRules[1] ? [parsedRules[1]] : [] },
    );
    expect(lenientRes.blocked).toBe(false);

    // 2. failClosed: true blocks on non-zero exit code 1
    const strictErrRes = await runLifecycleHooks(
      {
        event: "PreToolUse",
        sessionId: "s-strict-err",
        projectPath: projectDir,
        toolKind: "execute",
        toolTitle: "run_command",
      },
      { rules: parsedRules[0] ? [parsedRules[0]] : [] },
    );
    expect(strictErrRes.blocked).toBe(true);
    expect(strictErrRes.reason).toContain("scanner crashed");

    // 3. failClosed: true blocks on timeout and tears down child process tree cleanly
    const strictTimeoutRes = await runLifecycleHooks(
      {
        event: "PreToolUse",
        sessionId: "s-strict-timeout",
        projectPath: projectDir,
        toolKind: "execute",
        toolTitle: "run_command",
      },
      {
        rules: [
          {
            id: "slow-guard",
            event: "PreToolUse",
            command: 'node -e "setTimeout(() => {}, 10000)"',
            timeoutMs: 600,
            failClosed: true,
          },
        ],
      },
    );
    expect(strictTimeoutRes.blocked).toBe(true);
    expect(strictTimeoutRes.executed[0]?.timedOut).toBe(true);
    expect(strictTimeoutRes.reason).toContain("timeout");
  });

  it("killProcessTree safely terminates spawned process trees and ignores null/undefined", async () => {
    expect(() => killProcessTree(null)).not.toThrow();
    expect(() => killProcessTree(undefined)).not.toThrow();

    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], {
      stdio: "ignore",
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    const closed = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("close", () => resolve());
    });
    await killProcessTree(child);
    await Promise.race([
      closed,
      new Promise<void>((_, reject) =>
        setTimeout(
          () => reject(new Error("child process did not exit after killProcessTree")),
          4000,
        ),
      ),
    ]);
  });
});
