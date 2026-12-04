import path from "node:path";
import type { PermissionMode, SessionMode } from "@agy-desktop/shared";
import { shell } from "electron";
import {
  assertAllowedWorkspaceRoot,
  cancelWorkspaceChecks,
  createGitPullRequest,
  detectWorkspaceChecks,
  getGitPrStatus,
  isSafeExternalPrUrl,
  runWorkspaceChecks,
} from "../gitDeliveryService.ts";
import {
  listTrustedWorkspaceScripts,
  revokeWorkspaceScriptTrust,
  trustWorkspaceScript,
} from "../workspaceTrustService.ts";
import { runWorktreeSetup, runWorktreeTeardown } from "../worktreeSetupService.ts";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";
import { revertSingleGitHunk, validateWorktreeFolderPath } from "./helpers.ts";

export function registerGitReviewHandlers(ctx: IpcHandlerContext): void {
  const {
    host,
    agent,
    prAutoFix,
    reviewQueueService,
    diagnosticsLogger,
    handleTrusted,
    recordAudit,
    collectAllowedHookProjectRoots,
    resolveVerifiedDeliveryWorkspace,
  } = ctx;

  // Review & Git
  handleTrusted("review:status", (_ev, projectPath: string) =>
    host.call("review.status", { projectPath }),
  );
  handleTrusted("review:listTurnSnapshots", (_ev, sessionId: string) =>
    host.call("review.listTurnSnapshots", { sessionId }),
  );
  handleTrusted("review:workingTreeDiff", (_ev, projectPath: string) =>
    host.call("review.workingTreeDiff", { projectPath }),
  );
  handleTrusted("review:rollbackSnapshot", async (_ev, projectPath: string, snapshotId: string) => {
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.rollbackSnapshot", { projectPath: verifiedPath, snapshotId });
  });
  handleTrusted("review:rollbackTurn", async (_ev, projectPath: string, turnId: string) => {
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.rollbackTurn", { projectPath: verifiedPath, turnId });
  });
  handleTrusted(
    "review:commit",
    async (_ev, projectPath: string, message: string, relPaths?: string[]) => {
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
      return host.call("review.commit", { projectPath: verifiedPath, message, relPaths });
    },
  );

  // Git Worktrees
  handleTrusted("worktree:probe", (_ev, projectPath: string) =>
    host.call("worktree.probe", { projectPath }),
  );
  handleTrusted(
    "worktree:create",
    async (
      _ev,
      input: {
        projectId: string;
        projectPath: string;
        sessionTitle?: string;
        baseBranch?: string | null;
        backendId?: string | null;
        mode?: SessionMode;
        permissionMode?: PermissionMode;
        modelId?: string | null;
        thoughtLevel?: string | null;
      },
    ) => {
      const res = await host.call("worktree.create", input);
      if (res.session.worktreePath) {
        const setup = await runWorktreeSetup({
          projectPath: input.projectPath,
          worktreePath: res.session.worktreePath,
          branch: res.session.worktreeBranch,
          onLog: (level, msg) => diagnosticsLogger.log("main", level, msg),
        }).catch(() => null);
        if (setup?.ran) {
          recordAudit(
            "worktree",
            "worktree.setup",
            `Worktree setup (${setup.configSource ?? "config"}): copied ${setup.copiedFiles.length} file(s), ran ${setup.commands.length} command(s)`,
            {
              configSource: setup.configSource,
              copiedFiles: setup.copiedFiles,
              errors: setup.errors,
            },
            setup.errors.length > 0 ? "warn" : "info",
            res.session.id,
          );
        }
      }
      return res;
    },
  );
  handleTrusted("worktree:list", (_ev, projectPath: string) =>
    host.call("worktree.list", { projectPath }),
  );
  handleTrusted(
    "worktree:status",
    (_ev, projectPath: string, worktreePath: string, baseBranch: string) =>
      host.call("worktree.status", { projectPath, worktreePath, baseBranch }),
  );
  handleTrusted(
    "worktree:sync",
    (_ev, projectPath: string, worktreePath: string, baseBranch: string) =>
      host.call("worktree.sync", { projectPath, worktreePath, baseBranch }),
  );
  handleTrusted(
    "worktree:merge",
    async (
      _ev,
      input: {
        projectPath: string;
        worktreePath: string;
        branch: string;
        baseBranch: string;
        previewOnly?: boolean;
        sessionId?: string | null;
      },
    ) => {
      const res = await host.call("worktree.merge", input);
      if (!input.previewOnly) {
        recordAudit(
          "worktree",
          "worktree.merge",
          `Merged worktree branch ${input.branch} into ${input.baseBranch} (${res.ok ? "ok" : "failed"})`,
          { branch: input.branch, baseBranch: input.baseBranch, ok: res.ok },
          res.ok ? "info" : "warn",
          input.sessionId,
        );
      }
      return res;
    },
  );
  handleTrusted(
    "worktree:cleanup",
    async (
      _ev,
      input: {
        projectPath: string;
        worktreePath: string;
        branch: string;
        sessionId?: string | null;
        force?: boolean;
      },
    ) => {
      if (input.sessionId) {
        await agent.closeSession(input.sessionId);
      }
      await runWorktreeTeardown({
        projectPath: input.projectPath,
        worktreePath: input.worktreePath,
        branch: input.branch,
        onLog: (level, msg) => diagnosticsLogger?.log("main", level, msg),
      }).catch(() => {});
      const res = await host.call("worktree.cleanup", input);
      recordAudit(
        "worktree",
        "worktree.cleanup",
        `Cleaned up worktree branch ${input.branch}`,
        { branch: input.branch, worktreePath: input.worktreePath },
        "warn",
        input.sessionId,
      );
      return res;
    },
  );
  handleTrusted("worktree:openFolder", async (ev, worktreePath: string) => {
    assertTrustedIpcSender(ev);
    const safeDir = validateWorktreeFolderPath(worktreePath);
    const verifiedDir = await resolveVerifiedDeliveryWorkspace(safeDir);
    await shell.openPath(verifiedDir);
  });

  // --- Atomic Git Hunk Revert (B2) ---
  handleTrusted(
    "review:revertHunk",
    async (ev, input: { projectPath: string; relPath: string; patch: string }) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const res = await revertSingleGitHunk({ ...input, projectPath: verifiedPath });
      recordAudit(
        "review",
        "review.revert_hunk",
        res.ok
          ? `Reverted diff hunk in ${input.relPath}`
          : `Failed to revert diff hunk in ${input.relPath}: ${res.error ?? "unknown"}`,
        { projectPath: verifiedPath, relPath: input.relPath, ok: res.ok },
        res.ok ? "info" : "warn",
      );
      return res;
    },
  );

  // --- Workspace Script Trust Registry (A3: .agy/hooks.json & worktree setup scripts) ---
  handleTrusted("workspaceTrust:list", (ev) => {
    assertTrustedIpcSender(ev);
    return listTrustedWorkspaceScripts();
  });
  handleTrusted(
    "workspaceTrust:trust",
    async (ev, input: { projectPath: string; fileRelPath: string }) => {
      assertTrustedIpcSender(ev);
      const resolvedProj = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const rel = input.fileRelPath.trim().replace(/\\/g, "/");
      const allowedRels = new Set([
        ".agy/hooks.json",
        ".agy/worktree-setup.json",
        ".cursor/worktrees.json",
      ]);
      if (!allowedRels.has(rel)) {
        throw new Error(`Unsupported workspace script path for trust: ${rel}`);
      }
      const fullPath = path.resolve(resolvedProj, rel);
      const entry = trustWorkspaceScript(resolvedProj, rel, fullPath);
      recordAudit(
        "security",
        "workspace_script.trust",
        `Trusted workspace script ${rel} (${entry.sha256.slice(0, 12)})`,
        { projectPath: resolvedProj, fileRelPath: rel, sha256: entry.sha256 },
        "warn",
      );
      return entry;
    },
  );
  handleTrusted(
    "workspaceTrust:revoke",
    (ev, input: { projectPath: string; fileRelPath?: string }) => {
      assertTrustedIpcSender(ev);
      revokeWorkspaceScriptTrust(input.projectPath, input.fileRelPath);
      return { ok: true as const };
    },
  );

  // PR CI AutoFix Service
  handleTrusted("autofix:getState", (ev) => {
    assertTrustedIpcSender(ev);
    return prAutoFix.getState();
  });
  handleTrusted(
    "autofix:upsertWatch",
    async (
      ev,
      input: {
        id?: string;
        projectId: string;
        repoPath: string;
        prNumber?: number | null;
        enabled?: boolean;
        intervalSec?: number;
        maxConsecutiveFailures?: number;
      },
    ) => {
      assertTrustedIpcSender(ev);
      if (
        input.prNumber !== null &&
        input.prNumber !== undefined &&
        (!Number.isInteger(input.prNumber) || input.prNumber <= 0)
      ) {
        throw new Error("Invalid prNumber: must be a positive integer");
      }
      const verifiedRepoPath = await resolveVerifiedDeliveryWorkspace(input.repoPath);
      return prAutoFix.upsertWatch({
        ...input,
        repoPath: verifiedRepoPath,
      });
    },
  );
  handleTrusted("autofix:removeWatch", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    prAutoFix.removeWatch(id);
    return { ok: true as const };
  });
  handleTrusted("autofix:resetCircuit", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return prAutoFix.resetCircuit(id);
  });
  handleTrusted("autofix:checkNow", (ev, id: string) => {
    assertTrustedIpcSender(ev);
    return prAutoFix.checkNow(id);
  });

  // --- Git Delivery Loop, Merge Readiness Checks & PR Integration (P0-2) ---
  handleTrusted("gitDelivery:listBranches", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.listBranches", { projectPath: verifiedPath });
  });

  handleTrusted(
    "gitDelivery:checkoutBranch",
    async (ev, input: { projectPath: string; branch: string; create?: boolean }) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const res = await host.call("review.checkoutBranch", {
        projectPath: verifiedPath,
        branch: input.branch,
        create: Boolean(input.create),
      });
      recordAudit(
        "worktree",
        "git_delivery.checkout_branch",
        `${input.create ? "Created & checked out" : "Checked out"} branch '${input.branch}'`,
        {
          projectPath: verifiedPath,
          branch: input.branch,
          create: Boolean(input.create),
          ok: res.ok,
        },
        res.ok ? "info" : "warn",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:commitLog", async (ev, projectPath: string, limit?: number) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.commitLog", { projectPath: verifiedPath, limit: limit ?? 20 });
  });

  handleTrusted("gitDelivery:commitDiff", async (ev, projectPath: string, hash: string) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("review.commitDiff", { projectPath: verifiedPath, hash });
  });

  handleTrusted(
    "gitDelivery:pushBranch",
    async (ev, input: { projectPath: string; remote?: string | null; branch?: string | null }) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      const res = await host.call("review.pushBranch", {
        projectPath: verifiedPath,
        remote: input.remote ?? null,
        branch: input.branch ?? null,
      });
      recordAudit(
        "worktree",
        "git_delivery.push_branch",
        `Pushed branch '${res.branch || input.branch || "HEAD"}' to ${res.remote}`,
        { projectPath: verifiedPath, remote: res.remote, branch: res.branch, ok: res.ok },
        res.ok ? "warn" : "error",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:detectChecks", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = await collectAllowedHookProjectRoots();
    return detectWorkspaceChecks(projectPath, allowedRoots);
  });

  handleTrusted(
    "gitDelivery:runChecks",
    async (ev, projectPath: string, checkIds?: string[] | null) => {
      assertTrustedIpcSender(ev);
      const allowedRoots = await collectAllowedHookProjectRoots();
      const res = await runWorkspaceChecks(projectPath, checkIds ?? null, {
        allowedProjectRoots: allowedRoots,
      });
      recordAudit(
        "worktree",
        "git_delivery.run_checks",
        `Ran ${res.results.length} pre-merge quality check(s) (allPassed=${String(res.allPassed)})`,
        {
          projectPath: res.projectPath,
          allPassed: res.allPassed,
          checks: res.results.map((r) => ({
            id: r.id,
            status: r.status,
            durationMs: r.durationMs,
          })),
        },
        res.allPassed ? "info" : "warn",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:cancelChecks", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    const cancelled = cancelWorkspaceChecks(verifiedPath);
    recordAudit(
      "worktree",
      "git_delivery.cancel_checks",
      `Cancelled running pre-merge checks (cancelled=${String(cancelled)})`,
      { projectPath: verifiedPath, cancelled },
      "info",
    );
    return { cancelled };
  });

  handleTrusted(
    "gitDelivery:getPrStatus",
    async (ev, projectPath: string, baseBranch?: string | null) => {
      assertTrustedIpcSender(ev);
      const allowedRoots = await collectAllowedHookProjectRoots();
      const verifiedPath = assertAllowedWorkspaceRoot(projectPath, allowedRoots);
      const branchInfo = await host.call("review.listBranches", { projectPath: verifiedPath });
      return getGitPrStatus({
        projectPath: verifiedPath,
        originUrl: branchInfo.originUrl,
        currentBranch: branchInfo.current,
        baseBranch: baseBranch ?? null,
        allowedProjectRoots: allowedRoots,
      });
    },
  );

  handleTrusted(
    "gitDelivery:createPr",
    async (
      ev,
      input: {
        projectPath: string;
        title: string;
        body: string;
        base?: string | null;
        draft?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const allowedRoots = await collectAllowedHookProjectRoots();
      const verifiedPath = assertAllowedWorkspaceRoot(input.projectPath, allowedRoots);
      const branchInfo = await host.call("review.listBranches", { projectPath: verifiedPath });
      const res = await createGitPullRequest({
        projectPath: verifiedPath,
        title: input.title,
        body: input.body,
        base: input.base ?? null,
        draft: Boolean(input.draft),
        originUrl: branchInfo.originUrl,
        currentBranch: branchInfo.current,
        allowedProjectRoots: allowedRoots,
      });
      recordAudit(
        "worktree",
        "git_delivery.create_pr",
        `Create PR '${input.title.slice(0, 80)}' (ok=${String(res.ok)})`,
        {
          projectPath: verifiedPath,
          branch: branchInfo.current,
          base: input.base ?? null,
          draft: Boolean(input.draft),
          ok: res.ok,
          url: res.url ?? null,
        },
        res.ok ? "warn" : "info",
      );
      return res;
    },
  );

  handleTrusted("gitDelivery:openExternalUrl", async (ev, rawUrl: string) => {
    assertTrustedIpcSender(ev);
    if (!isSafeExternalPrUrl(rawUrl)) {
      throw new Error(`Blocked unsafe external URL protocol: ${rawUrl}`);
    }
    await shell.openExternal(rawUrl.trim());
    recordAudit(
      "worktree",
      "git_delivery.open_pr_url",
      `Opened external PR URL`,
      { url: rawUrl.trim() },
      "info",
    );
    return { ok: true };
  });

  handleTrusted("reviewQueue:count", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.count(projectId);
  });
  handleTrusted(
    "reviewQueue:list",
    (ev, options?: { projectId?: string | null; includeDismissed?: boolean }) => {
      assertTrustedIpcSender(ev);
      return reviewQueueService.list(options);
    },
  );
  handleTrusted("reviewQueue:runChecks", (ev, itemId: string) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.runChecks(itemId);
  });
  handleTrusted(
    "reviewQueue:createPr",
    (
      ev,
      input: {
        itemId: string;
        title?: string;
        body?: string;
        base?: string | null;
        draft?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return reviewQueueService.createPr(input);
    },
  );
  handleTrusted(
    "reviewQueue:mergeWorktree",
    (ev, input: { itemId: string; previewOnly?: boolean }) => {
      assertTrustedIpcSender(ev);
      return reviewQueueService.mergeWorktree(input);
    },
  );
  handleTrusted("reviewQueue:fixChecksWithAi", (ev, itemId: string) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.fixChecksWithAi(itemId);
  });
  handleTrusted("reviewQueue:dismiss", (ev, itemId: string) => {
    assertTrustedIpcSender(ev);
    return reviewQueueService.dismiss(itemId);
  });
}
