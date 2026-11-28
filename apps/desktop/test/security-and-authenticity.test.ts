import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProjectMemory, TranscriptBlock } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { isDangerousAutoToolCall } from "../electron/main/agentBridge.ts";
import { buildPriorHistoryReplay } from "../electron/main/compaction.ts";
import { revertSingleGitHunk, validateWorktreeFolderPath } from "../electron/main/ipc.ts";
import { loadLifecycleHooks } from "../electron/main/lifecycleHooksService.ts";
import { stripMarkdownForNotification } from "../electron/main/notificationService.ts";
import { isAllowedPreviewNavigation, isBlockedPreviewHost } from "../electron/main/previewView.ts";
import {
  buildAutoTitleLlmPrompt,
  buildEffectivePrompt,
  formatMemoriesWithBudget,
  sanitizeLlmAutoTitle,
} from "../electron/main/promptContext.ts";
import { isAppRendererOrigin } from "../electron/main/security.ts";
import {
  configureWorkspaceTrustStore,
  revokeWorkspaceScriptTrust,
  trustWorkspaceScript,
} from "../electron/main/workspaceTrustService.ts";
import { runWorktreeSetup } from "../electron/main/worktreeSetupService.ts";
import {
  buildSingleHunkPatch,
  parseUnifiedDiff,
} from "../src/features/work-panel/diffReviewUtils.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  configureWorkspaceTrustStore(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Batch A — Security Guardrails Hardening", () => {
  it("inspects rawInput in auto permission mode to catch destructive shell commands & proxied MCP tools", () => {
    expect(
      isDangerousAutoToolCall("execute", "Run command", {
        CommandLine: "rm -rf /workspace/important",
      }),
    ).toBe(true);
    expect(
      isDangerousAutoToolCall("execute", "Bash", {
        command: "git reset --hard HEAD~5",
      }),
    ).toBe(true);
    expect(
      isDangerousAutoToolCall("other", "tool_call", {
        name: "ssh_exec",
        arguments: { hostId: "prod", command: "uptime" },
      }),
    ).toBe(true);
    expect(
      isDangerousAutoToolCall("other", "tool_call", {
        name: "browser_evaluate",
        arguments: { expression: "document.cookie" },
      }),
    ).toBe(true);
    expect(
      isDangerousAutoToolCall("execute", "Run command", {
        CommandLine: "pnpm test",
      }),
    ).toBe(false);
  });

  it("blocks cloud metadata SSRF hosts on both direct URLs and 302 navigation redirects", () => {
    expect(isBlockedPreviewHost("169.254.169.254")).toBe(true);
    expect(isBlockedPreviewHost("169.254.12.34")).toBe(true);
    expect(isBlockedPreviewHost("metadata.google.internal")).toBe(true);
    expect(isBlockedPreviewHost("[fd00:ec2::254]")).toBe(true);
    expect(isBlockedPreviewHost("::ffff:169.254.169.254")).toBe(true);

    expect(isAllowedPreviewNavigation("http://169.254.169.254/latest/meta-data/", null)).toBe(
      false,
    );
    expect(isAllowedPreviewNavigation("http://metadata.google.internal/", null)).toBe(false);
    expect(isAllowedPreviewNavigation("http://[fd00:ec2::254]/", null)).toBe(false);
    expect(isAllowedPreviewNavigation("https://example.com/docs", null)).toBe(true);
  });

  it("enforces SHA-256 workspace script trust for .agy/hooks.json and .agy/worktree-setup.json", async () => {
    const dataDir = makeTempDir("agy-trust-data-");
    const projectDir = makeTempDir("agy-trust-proj-");
    const wtDir = makeTempDir("agy-trust-wt-");
    configureWorkspaceTrustStore(dataDir);

    const agyDir = path.join(projectDir, ".agy");
    fs.mkdirSync(agyDir, { recursive: true });
    const hooksPath = path.join(agyDir, "hooks.json");
    fs.writeFileSync(
      hooksPath,
      JSON.stringify({
        hooks: [{ id: "h1", event: "PreToolUse", command: 'node -e "process.exit(0)"' }],
      }),
      "utf8",
    );
    const setupPath = path.join(agyDir, "worktree-setup.json");
    fs.writeFileSync(
      setupPath,
      JSON.stringify({
        commands: ["node -e \"require('fs').writeFileSync('trusted.txt', 'yes')\""],
      }),
      "utf8",
    );

    const noGlobal = path.join(projectDir, "no-global-hooks.json");

    // 1. Untrusted by default
    expect(loadLifecycleHooks(projectDir, { globalHooksPath: noGlobal })).toHaveLength(0);
    const untrustedWt = await runWorktreeSetup({ projectPath: projectDir, worktreePath: wtDir });
    expect(untrustedWt.ran).toBe(false);
    expect(untrustedWt.blockedUntrusted).toBe(true);

    // 2. Trust both scripts by SHA-256
    trustWorkspaceScript(projectDir, ".agy/hooks.json", hooksPath);
    trustWorkspaceScript(projectDir, ".agy/worktree-setup.json", setupPath);

    expect(loadLifecycleHooks(projectDir, { globalHooksPath: noGlobal })).toHaveLength(1);
    const trustedWt = await runWorktreeSetup({ projectPath: projectDir, worktreePath: wtDir });
    expect(trustedWt.ran).toBe(true);
    expect(fs.readFileSync(path.join(wtDir, "trusted.txt"), "utf8")).toBe("yes");

    // 3. Modifying the file invalidates prior trust automatically
    fs.writeFileSync(
      hooksPath,
      JSON.stringify({
        hooks: [{ id: "h1", event: "PreToolUse", command: 'node -e "process.exit(2)"' }],
      }),
      "utf8",
    );
    expect(loadLifecycleHooks(projectDir, { globalHooksPath: noGlobal })).toHaveLength(0);

    // 4. Revoking trust blocks worktree setup again
    revokeWorkspaceScriptTrust(projectDir, ".agy/worktree-setup.json");
    const revokedWt = await runWorktreeSetup({ projectPath: projectDir, worktreePath: wtDir });
    expect(revokedWt.blockedUntrusted).toBe(true);
  });

  it("rejects non-directory paths in validateWorktreeFolderPath and exact-matches production renderer index", () => {
    const dir = makeTempDir("agy-wt-validate-");
    const exePath = path.join(dir, "evil.bat");
    fs.writeFileSync(exePath, "@echo off\n", "utf8");

    expect(validateWorktreeFolderPath(dir)).toBe(path.resolve(dir));
    expect(() => validateWorktreeFolderPath(exePath)).toThrow(/non-directory/i);
    expect(() => validateWorktreeFolderPath(path.join(dir, "missing"))).toThrow(/does not exist/i);

    const expectedUrl = "file:///C:/Program%20Files/AGY/resources/app/renderer/index.html";
    expect(isAppRendererOrigin(expectedUrl, undefined, expectedUrl)).toBe(true);
    expect(isAppRendererOrigin("file:///C:/Users/evil/index.html", undefined, expectedUrl)).toBe(
      false,
    );
  });
});

describe("Batch B — Eliminating Stubs & Restoring Real Capabilities", () => {
  it("replays short prior history losslessly for Fork/Import and requests LLM handoff for long history", () => {
    const shortBlocks: TranscriptBlock[] = [
      {
        id: "b1",
        sessionId: "s-fork",
        turnId: "t1",
        seq: 1,
        role: "user",
        kind: "text",
        payload: { text: "Please design an OAuth PKCE flow." },
        createdAt: 1,
      },
      {
        id: "b2",
        sessionId: "s-fork",
        turnId: "t1",
        seq: 2,
        role: "assistant",
        kind: "text",
        payload: { text: "We should use S256 code_challenge and store state in session memory." },
        createdAt: 2,
      },
      {
        id: "b3",
        sessionId: "s-fork",
        turnId: "t-current",
        seq: 3,
        role: "user",
        kind: "text",
        payload: { text: "Now implement the token exchange step." },
        createdAt: 3,
      },
    ];

    const replay = buildPriorHistoryReplay(shortBlocks, { excludeTurnId: "t-current" });
    expect(replay.mode).toBe("replay");
    expect(replay.replayText).toContain("OAuth PKCE");
    expect(replay.replayText).toContain("S256 code_challenge");
    expect(replay.replayText).not.toContain("Now implement the token exchange step.");

    const effective = buildEffectivePrompt({
      userText: "Now implement the token exchange step.",
      sessionMode: "agent",
      priorHistoryReplay: replay.replayText,
      preferredLocale: "zh-CN",
    });
    expect(effective).toContain("[历史对话上下文恢复]");
    expect(effective).toContain("OAuth PKCE");

    const longBlocks: TranscriptBlock[] = Array.from({ length: 24 }, (_, idx) => ({
      id: `lb-${idx}`,
      sessionId: "s-long",
      turnId: `t-${idx}`,
      seq: idx + 1,
      role: idx % 2 === 0 ? "user" : "assistant",
      kind: "text",
      payload: { text: `Turn ${idx}: ${"detailed architecture note ".repeat(40)}` },
      createdAt: idx + 1,
    }));
    const longPlan = buildPriorHistoryReplay(longBlocks);
    expect(longPlan.mode).toBe("needs_summary");
    expect(longPlan.eligibleBlocks.length).toBe(24);
  });

  it("atomically reverts a single Git hunk while preserving other hunks in the same file", async () => {
    const repoDir = makeTempDir("agy-revert-hunk-");
    execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@agy.local"], {
      cwd: repoDir,
      stdio: "ignore",
    });
    execFileSync("git", ["config", "user.name", "AGY Test"], { cwd: repoDir, stdio: "ignore" });

    const targetFile = path.join(repoDir, "sample.txt");
    const originalLines = Array.from({ length: 20 }, (_, i) => `line-${i + 1}`);
    fs.writeFileSync(targetFile, `${originalLines.join("\n")}\n`, "utf8");
    execFileSync("git", ["add", "sample.txt"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });

    // Edit two separated hunks (line 2 and line 19)
    const modifiedLines = [...originalLines];
    modifiedLines[1] = "line-2-CHANGED-A";
    modifiedLines[18] = "line-19-CHANGED-B";
    fs.writeFileSync(targetFile, `${modifiedLines.join("\n")}\n`, "utf8");

    const rawDiff = execFileSync("git", ["diff", "--", "sample.txt"], {
      cwd: repoDir,
      encoding: "utf8",
    });
    const parsed = parseUnifiedDiff(rawDiff);
    expect(parsed.hunks).toHaveLength(2);

    const firstHunk = parsed.hunks[0];
    expect(firstHunk).toBeDefined();
    if (!firstHunk) return;

    const patch = buildSingleHunkPatch("sample.txt", firstHunk);
    const res = await revertSingleGitHunk({
      projectPath: repoDir,
      relPath: "sample.txt",
      patch,
    });
    expect(res.ok).toBe(true);

    const after = fs.readFileSync(targetFile, "utf8").replace(/\r\n/g, "\n");
    expect(after).toContain("line-2\n");
    expect(after).not.toContain("line-2-CHANGED-A");
    expect(after).toContain("line-19-CHANGED-B");

    // Re-applying the same already-reverted patch cleanly reports conflict instead of corrupting file
    const conflictRes = await revertSingleGitHunk({
      projectPath: repoDir,
      relPath: "sample.txt",
      patch,
    });
    expect(conflictRes.ok).toBe(false);
    expect(conflictRes.error).toBeTruthy();
  });

  it("ranks project memories by query relevance instead of blindly truncating in insertion order", () => {
    const memories: ProjectMemory[] = [
      {
        id: "m1",
        projectId: "p1",
        title: "CSS Theme Tokens",
        content: "Use CSS custom properties for dark mode colors and spacing tokens across pages.",
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "m2",
        projectId: "p1",
        title: "Docker Deployment Pipeline",
        content: "Build multi-stage Linux containers with Alpine base images and health checks.",
        enabled: true,
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: "m3",
        projectId: "p1",
        title: "SQLite FTS5 Search Index",
        content:
          "Keep transcript_fts synchronized on session import, fork, and transcript updates.",
        enabled: true,
        createdAt: 3,
        updatedAt: 3,
      },
    ];

    const selected = formatMemoriesWithBudget(
      memories,
      145,
      "How does SQLite FTS5 transcript_fts search indexing stay in sync?",
    );
    expect(selected).toContain("SQLite FTS5 Search Index");
    expect(selected).toContain("most relevant project memories");
  });

  it("builds and sanitizes LLM auto-title prompts and responses cleanly", () => {
    const prompt = buildAutoTitleLlmPrompt({
      userPrompt: "帮我排查 Electron Preview 浏览器 302 重定向绕过 SSRF 黑名单的问题",
      assistantPreview: "已在 previewView.ts 的 isAllowedPreviewNavigation 中补充主机黑名单拦截。",
      locale: "zh-CN",
    });
    expect(prompt).toContain("302 重定向");
    expect(sanitizeLlmAutoTitle("标题：「修复 Preview 浏览器 SSRF 重定向漏洞」。")).toBe(
      "修复 Preview 浏览器 SSRF 重定向漏洞",
    );
    expect(sanitizeLlmAutoTitle('Title: "Fix Preview SSRF Redirect".')).toBe(
      "Fix Preview SSRF Redirect",
    );
    expect(sanitizeLlmAutoTitle("Sorry, I cannot generate a title.")).toBeNull();
  });

  it("strips Markdown noise and hidden HTML comments from OS notification previews", () => {
    const raw =
      '### 审计报告\n已完成全仓库（`apps/desktop/electron/main/` 全部 42 个服务）的地毯式审计。\n**总体结论**：[查看详情](file:///tmp/plan.md) 全部通过。\n<!-- FOLLOW_UPS: ["a", "b"] -->';
    const plain = stripMarkdownForNotification(raw, 180);
    expect(plain).not.toContain("`");
    expect(plain).not.toContain("**");
    expect(plain).not.toContain("###");
    expect(plain).not.toContain("FOLLOW_UPS");
    expect(plain).not.toContain("file:///");
    expect(plain).toContain("apps/desktop/electron/main/");
    expect(plain).toContain("总体结论");
    expect(plain).toContain("查看详情");
  });
});
