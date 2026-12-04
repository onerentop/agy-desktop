import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  AttachmentInput,
  ComputerActionInput,
  LifecycleHookConfigFile,
  PermissionDryRunInput,
  PermissionMode,
  PermissionRuleUpsertInput,
  SendPromptInput,
} from "@agy-desktop/shared";
import { dialog } from "electron";
import {
  getLifecycleHooksSnapshot,
  revokeProjectLifecycleHooksTrust,
  saveLifecycleHookConfig,
  trustProjectLifecycleHooks,
} from "../lifecycleHooksService.ts";
import { checkConcurrencyBudget } from "../orchestratorService.ts";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";
import { mimeFromExt } from "./helpers.ts";

export function registerAgentHandlers(ctx: IpcHandlerContext): void {
  const {
    getWindow,
    host,
    agent,
    extensions,
    computerUse,
    activeDataDir,
    approvedImageAttachmentPaths,
    approvedFileAttachmentPaths,
    handleTrusted,
    recordAudit,
    collectAllowedHookProjectRoots,
  } = ctx;

  // Subagents (built-in + SQLite custom + ~/.agents/subagents & project markdown)
  handleTrusted("subagents:list", (_ev, projectPath?: string | null) =>
    extensions.listSubagents(projectPath),
  );
  handleTrusted(
    "subagents:create",
    async (
      _ev,
      input: {
        slug: string;
        name: string;
        description?: string;
        systemPrompt?: string;
        model?: string | null;
        permissionMode?: PermissionMode | null;
        tools?: string[];
        enabled?: boolean;
      },
    ) => {
      const res = await extensions.createSubagent(input);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:update",
    async (
      _ev,
      input: {
        id: string;
        slug?: string;
        name?: string;
        description?: string;
        systemPrompt?: string;
        model?: string | null;
        permissionMode?: PermissionMode | null;
        tools?: string[];
        enabled?: boolean;
      },
    ) => {
      const res = await extensions.updateSubagent(input);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:toggle",
    async (_ev, id: string, enabled: boolean, projectPath?: string | null) => {
      const res = await extensions.toggleSubagent(id, enabled, projectPath);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:setModel",
    async (_ev, id: string, model: string | null, projectPath?: string | null) => {
      const res = await extensions.setSubagentModel(id, model, projectPath);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted(
    "subagents:setThoughtLevel",
    async (_ev, id: string, thoughtLevel: string | null, projectPath?: string | null) => {
      const res = await extensions.setSubagentThoughtLevel(id, thoughtLevel, projectPath);
      agent.invalidateCaches();
      return res;
    },
  );
  handleTrusted("subagents:delete", async (_ev, id: string) => {
    await extensions.deleteSubagent(id);
    agent.invalidateCaches();
  });

  // Agent
  handleTrusted("agent:sendPrompt", (_ev, input: SendPromptInput) => agent.sendPrompt(input));
  handleTrusted("agent:preattachSession", (_ev, sessionId: string) => {
    agent.schedulePreattachSession(sessionId);
  });
  handleTrusted("agent:removeQueuedPrompt", (_ev, sessionId: string, queueItemId: string) => {
    agent.removeQueuedPrompt(sessionId, queueItemId);
  });
  handleTrusted("agent:steerQueuedPrompt", (_ev, sessionId: string, queueItemId: string) =>
    agent.steerQueuedPrompt(sessionId, queueItemId),
  );
  handleTrusted("agent:cancelTurn", (_ev, sessionId: string) => agent.cancelTurn(sessionId));
  handleTrusted(
    "agent:respondPermission",
    async (
      _ev,
      input: {
        requestId: string;
        decision: "allow_once" | "allow_session" | "deny";
        optionId?: string;
      },
    ) => {
      recordAudit(
        "permission",
        `permission.${input.decision}`,
        `Permission decision: ${input.decision}`,
        {
          requestId: input.requestId,
          decision: input.decision,
        },
      );
      return await agent.respondPermission(input);
    },
  );
  handleTrusted(
    "agent:respondAsk",
    (_ev, input: { requestId: string; optionIds: string[]; customAnswer?: string }) =>
      agent.respondAsk(input),
  );
  handleTrusted(
    "agent:resolvePlan",
    (
      _ev,
      input: {
        approvalId: string;
        decision: "approved" | "rejected";
        permissionMode?: PermissionMode;
      },
    ) => agent.resolvePlan(input),
  );

  handleTrusted("agent:pickAttachments", async (): Promise<AttachmentInput[]> => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile", "multiSelections"],
          title: "Attach Files or Images",
        })
      : await dialog.showOpenDialog({
          properties: ["openFile", "multiSelections"],
          title: "Attach Files or Images",
        });
    if (res.canceled) return [];
    return res.filePaths.map((filePath) => {
      const { mimeType, type } = mimeFromExt(filePath);
      const resolved = path.resolve(filePath);
      if (type === "image") {
        approvedImageAttachmentPaths.add(resolved);
      } else {
        approvedFileAttachmentPaths.add(resolved);
      }
      return {
        name: path.basename(filePath),
        path: filePath,
        mimeType,
        type,
      };
    });
  });
  handleTrusted(
    "agent:savePastedImage",
    async (
      _ev,
      input: { dataBase64: string; mimeType: string; name?: string },
    ): Promise<AttachmentInput> => {
      // Persist inside activeDataDir (not os.tmpdir()/agy-d-paste which sweepStaleTempDirs deletes after 6h)
      const pasteDir = path.join(activeDataDir, "pasted-images");
      fs.mkdirSync(pasteDir, { recursive: true });
      const ext =
        input.mimeType === "image/jpeg"
          ? ".jpg"
          : input.mimeType === "image/webp"
            ? ".webp"
            : input.mimeType === "image/gif"
              ? ".gif"
              : ".png";
      const uniquePrefix = `paste-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
      const sanitizedBase = input.name?.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
      const fileName = sanitizedBase ? `${uniquePrefix}-${sanitizedBase}` : `${uniquePrefix}${ext}`;
      const filePath = path.join(pasteDir, fileName);
      const buf = Buffer.from(input.dataBase64, "base64");
      fs.writeFileSync(filePath, buf);
      approvedImageAttachmentPaths.add(path.resolve(filePath));
      return {
        name: fileName,
        path: filePath,
        mimeType: input.mimeType || "image/png",
        type: "image",
      };
    },
  );
  handleTrusted(
    "agent:inspectDroppedFiles",
    async (ev, filePaths: string[]): Promise<AttachmentInput[]> => {
      assertTrustedIpcSender(ev);
      const out: AttachmentInput[] = [];
      for (const filePath of filePaths) {
        if (!filePath || typeof filePath !== "string") continue;
        try {
          const stat = fs.statSync(filePath);
          if (!stat.isFile()) continue;
          const { mimeType, type } = mimeFromExt(filePath);
          const resolved = path.resolve(filePath);
          if (type === "image") {
            approvedImageAttachmentPaths.add(resolved);
          } else {
            approvedFileAttachmentPaths.add(resolved);
          }
          out.push({
            name: path.basename(filePath),
            path: filePath,
            mimeType,
            type,
          });
        } catch {
          // ignore unreadable dropped paths
        }
      }
      return out;
    },
  );

  // Batch 6: Custom Modes, Mode Runs, Persistent Todos, Background Tasks, Artifacts, Gen-UI
  handleTrusted("modes:list", () => host.call("modes.list", {}));
  handleTrusted(
    "modes:create",
    (
      _ev,
      input: {
        slug: string;
        name: string;
        description?: string;
        systemPrompt?: string;
        defaultMaxTurns?: number;
        defaultMaxTokens?: number;
        permissionMode?: PermissionMode | null;
      },
    ) => host.call("modes.create", input),
  );
  handleTrusted(
    "modes:update",
    (
      _ev,
      input: {
        id: string;
        slug?: string;
        name?: string;
        description?: string;
        systemPrompt?: string;
        defaultMaxTurns?: number;
        defaultMaxTokens?: number;
        permissionMode?: PermissionMode | null;
      },
    ) => host.call("modes.update", input),
  );
  handleTrusted("modes:delete", async (_ev, id: string) => {
    await host.call("modes.delete", { id });
  });

  handleTrusted("modeRun:get", (_ev, sessionId: string) => host.call("modeRun.get", { sessionId }));
  handleTrusted(
    "modeRun:start",
    (
      _ev,
      input: {
        sessionId: string;
        modeId: string;
        input?: string;
        maxTurns?: number | null;
        maxTokens?: number | null;
      },
    ) => host.call("modeRun.start", input),
  );
  handleTrusted("modeRun:pause", async (_ev, id: string, waitReason?: string | null) => {
    const updated = await host.call("modeRun.pause", { id, waitReason: waitReason ?? null });
    if (agent.isSessionRunning(updated.sessionId)) {
      await agent.cancelTurn(updated.sessionId).catch(() => {});
    }
    return updated;
  });
  handleTrusted("modeRun:resume", (_ev, id: string) => host.call("modeRun.resume", { id }));
  handleTrusted("modeRun:stop", async (_ev, id: string) => {
    const updated = await host.call("modeRun.stop", { id });
    if (agent.isSessionRunning(updated.sessionId)) {
      await agent.cancelTurn(updated.sessionId).catch(() => {});
    }
    return updated;
  });
  handleTrusted(
    "modeRun:updateBudget",
    (_ev, input: { id: string; maxTurns?: number | null; maxTokens?: number | null }) =>
      host.call("modeRun.updateBudget", input),
  );
  handleTrusted(
    "modeRun:finish",
    async (_ev, id: string, completionReport: Record<string, unknown>) => {
      const updated = await host.call("modeRun.finish", { id, completionReport });
      if (agent.isSessionRunning(updated.sessionId)) {
        await agent.cancelTurn(updated.sessionId).catch(() => {});
      }
      return updated;
    },
  );

  handleTrusted(
    "bg:start",
    async (ev, input: { sessionId: string; cwd: string; command: string }) => {
      assertTrustedIpcSender(ev);
      const [cfg, existing] = await Promise.all([agent.getConfig(), host.call("bg.list", {})]);
      const runningCount = existing.filter((t) => t.status === "running").length;
      const budget = checkConcurrencyBudget({
        activeCount: runningCount,
        requestedCount: 1,
        maxAllowed: cfg.maxConcurrentBgTasks,
        resourceLabel: "Background task",
      });
      if (!budget.ok) {
        throw new Error(budget.error);
      }
      const started = await host.call("bg.start", input);
      recordAudit(
        "background",
        "bg.start",
        `Started background command: ${input.command.slice(0, 120)}`,
        { cwd: input.cwd, taskId: started.id },
        "info",
        input.sessionId,
      );
      return started;
    },
  );
  handleTrusted("bg:list", (_ev, sessionId?: string) =>
    host.call("bg.list", sessionId ? { sessionId } : {}),
  );
  handleTrusted("bg:getOutput", (_ev, id: string) => host.call("bg.getOutput", { id }));
  handleTrusted("bg:stop", (_ev, id: string) => host.call("bg.stop", { id }));
  handleTrusted("bg:remove", async (_ev, id: string) => {
    await host.call("bg.remove", { id });
  });

  // --- Batch 9: Windows-Compatible Computer Use Safety Engine (B9-COMP-1) ---
  handleTrusted("computer:getPolicyState", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.getPolicyState();
  });
  handleTrusted("computer:getDisplayMetrics", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.getDisplayMetrics();
  });
  handleTrusted(
    "computer:updateSettings",
    (
      ev,
      input: {
        enabled?: boolean;
        defaultMaxSteps?: number;
        defaultTtlSeconds?: number;
        customBlockedProcesses?: string[];
        cdpEnabled?: boolean;
        cdpPort?: number;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return computerUse.updateSettings(input);
    },
  );
  handleTrusted("computer:cdpStatus", (ev, port?: number) => {
    assertTrustedIpcSender(ev);
    return computerUse.getCdpStatus(port);
  });
  handleTrusted("computer:cdpLaunch", (ev, port?: number) => {
    assertTrustedIpcSender(ev);
    return computerUse.launchCdpBrowser(port);
  });
  handleTrusted(
    "computer:requestGrant",
    (ev, input?: { sessionId?: string | null; maxSteps?: number; ttlSeconds?: number }) => {
      assertTrustedIpcSender(ev);
      return computerUse.requestGrant(input);
    },
  );
  handleTrusted("computer:emergencyStop", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.emergencyStop();
  });
  handleTrusted("computer:listCaptureSources", (ev) => {
    assertTrustedIpcSender(ev);
    return computerUse.listCaptureSources();
  });
  handleTrusted("computer:executeAction", (ev, input: ComputerActionInput) => {
    assertTrustedIpcSender(ev);
    return computerUse.executeAction(input);
  });

  // --- Declarative Fine-Grained Permission Rules (P0-1) ---
  handleTrusted("permissions:listRules", (ev, projectId?: string | null) => {
    assertTrustedIpcSender(ev);
    return host.call("permission.listRules", { projectId: projectId ?? null });
  });
  handleTrusted("permissions:upsertRule", async (ev, input: PermissionRuleUpsertInput) => {
    assertTrustedIpcSender(ev);
    const saved = await host.call("permission.upsertRule", input);
    recordAudit(
      "permission",
      "permission_rule.upsert",
      `${input.id ? "Updated" : "Created"} ${saved.scope} ${saved.effect} rule [${saved.toolKind}] '${saved.pattern}'`,
      {
        id: saved.id,
        scope: saved.scope,
        projectId: saved.projectId,
        effect: saved.effect,
        toolKind: saved.toolKind,
        pattern: saved.pattern,
        enabled: saved.enabled,
        priority: saved.priority,
      },
      saved.effect === "allow" ? "warn" : "info",
    );
    return saved;
  });
  handleTrusted("permissions:deleteRule", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    const res = await host.call("permission.deleteRule", { id });
    if (res.ok) {
      recordAudit(
        "permission",
        "permission_rule.delete",
        `Deleted permission rule ${id}`,
        { id },
        "warn",
      );
    }
    return res;
  });
  handleTrusted("permissions:toggleRule", async (ev, id: string, enabled: boolean) => {
    assertTrustedIpcSender(ev);
    const updated = await host.call("permission.toggleRule", { id, enabled: Boolean(enabled) });
    recordAudit(
      "permission",
      "permission_rule.toggle",
      `${updated.enabled ? "Enabled" : "Disabled"} ${updated.scope} ${updated.effect} rule '${updated.pattern}'`,
      { id: updated.id, enabled: updated.enabled },
      "info",
    );
    return updated;
  });
  handleTrusted("permissions:dryRun", (ev, input: PermissionDryRunInput) => {
    assertTrustedIpcSender(ev);
    return host.call("permission.dryRunRule", input);
  });

  // --- Lifecycle Hooks Visual Config & Workspace Trust (P0-1) ---
  handleTrusted("hooks:getSnapshot", async (ev, projectPath?: string | null) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = projectPath?.trim() ? await collectAllowedHookProjectRoots() : null;
    return getLifecycleHooksSnapshot({
      userDataDir: activeDataDir,
      projectPath: projectPath ?? null,
      allowedProjectRoots: allowedRoots,
    });
  });

  handleTrusted(
    "hooks:saveConfig",
    async (
      ev,
      input: {
        scope: "global" | "project";
        projectPath?: string | null;
        config: LifecycleHookConfigFile;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const allowedRoots =
        input.scope === "project" || input.projectPath?.trim()
          ? await collectAllowedHookProjectRoots()
          : null;
      const snapshot = saveLifecycleHookConfig({
        scope: input.scope,
        userDataDir: activeDataDir,
        projectPath: input.projectPath ?? null,
        config: input.config,
        allowedProjectRoots: allowedRoots,
      });
      recordAudit(
        "security",
        "hooks.save_config",
        `Saved ${input.scope} lifecycle hooks (${input.config?.hooks?.length ?? 0} rules)`,
        {
          scope: input.scope,
          projectPath: snapshot.projectPath,
          targetPath: input.scope === "global" ? snapshot.globalPath : snapshot.projectHooksPath,
          count: input.config?.hooks?.length ?? 0,
        },
        "warn",
      );
      return snapshot;
    },
  );

  handleTrusted("hooks:trustProject", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = await collectAllowedHookProjectRoots();
    const { snapshot, sha256 } = trustProjectLifecycleHooks({
      userDataDir: activeDataDir,
      projectPath,
      allowedProjectRoots: allowedRoots,
    });
    recordAudit(
      "security",
      "hooks.trust_project",
      `Trusted project .agy/hooks.json (${sha256.slice(0, 12)})`,
      { projectPath: snapshot.projectPath, sha256 },
      "warn",
    );
    return snapshot;
  });

  handleTrusted("hooks:revokeProjectTrust", async (ev, projectPath: string) => {
    assertTrustedIpcSender(ev);
    const allowedRoots = await collectAllowedHookProjectRoots();
    const snapshot = revokeProjectLifecycleHooksTrust({
      userDataDir: activeDataDir,
      projectPath,
      allowedProjectRoots: allowedRoots,
    });
    recordAudit(
      "security",
      "hooks.revoke_project_trust",
      `Revoked trust for project .agy/hooks.json`,
      { projectPath: snapshot.projectPath },
      "info",
    );
    return snapshot;
  });
}
