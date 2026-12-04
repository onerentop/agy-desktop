import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanLocalAntigravityUsage } from "@agy-desktop/antigravity-acp";
import type {
  AppConfig,
  AuthMethod,
  LogChannel,
  NetworkProxyConfig,
  S3SyncConfig,
  ThemeMode,
} from "@agy-desktop/shared";
import { app, dialog, shell } from "electron";
import {
  cleanupStorageFragmentsAsync,
  computeStorageInfoAsync,
  invalidateStorageInfoCache,
  relocateDataDirAsync,
  resetDataDirToDefault,
} from "../dataRelocation.ts";
import { scanCrashDumps } from "../diagnosticsLogger.ts";
import { applyElectronProxy, testProxyConnectivity } from "../networkProxy.ts";
import { applyWindowTheme } from "../window.ts";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";

export function registerConfigHandlers(ctx: IpcHandlerContext): void {
  const {
    getWindow,
    host,
    agent,
    launcher,
    power,
    vaultSync,
    diagnosticsLogger,
    defaultDataDir,
    activeDataDir,
    handleTrusted,
    recordAudit,
    pickFolderDialog,
    onRefreshTray,
  } = ctx;

  // Host
  handleTrusted("host:ping", () => host.call("host.ping", {}));

  // Config & Theme
  handleTrusted("config:get", () => agent.getConfig());
  handleTrusted("config:update", async (_ev, patch: Partial<AppConfig>) => {
    const updated = await agent.updateConfig(patch);
    if (patch.theme || patch.prismPalette !== undefined) {
      applyWindowTheme(getWindow(), updated.theme, updated.prismPalette);
    }
    if (patch.keepAwake !== undefined || patch.preventScreenSleep !== undefined) {
      power.apply({
        keepAwake: updated.keepAwake,
        preventScreenSleep: updated.preventScreenSleep,
      });
    }
    if (patch.keybindings !== undefined) {
      launcher.registerShortcut(updated.keybindings.launcher);
    }
    if (patch.locale !== undefined) {
      void onRefreshTray();
    }
    // Note: patch.agyBinaryOverride and patch.agentBackends are hot-refreshed inside agent.updateConfig(patch)
    // (clearing binary/status caches, closing idle affected runtimes, and deferring busy ones until turn end).
    if (patch.systemPrompt !== undefined) {
      // Invalidate idle runtimes asynchronously so UI toggles respond instantly
      void agent.invalidateRuntimes().catch(() => {});
      void host
        .call("audit.record", {
          category: "config",
          action: "system_prompt.update",
          summary: `Updated system prompt policy (preset=${updated.systemPrompt.preset}, stripDefaults=${String(updated.systemPrompt.stripDefaultCustomizations)})`,
          detail: {
            preset: updated.systemPrompt.preset,
            stripDefaultCustomizations: updated.systemPrompt.stripDefaultCustomizations,
            dedupeWorkspaceRules: updated.systemPrompt.dedupeWorkspaceRules,
            injectContextFirstTurnOnly: updated.systemPrompt.injectContextFirstTurnOnly,
            respectPiSystemFiles: updated.systemPrompt.respectPiSystemFiles,
          },
        })
        .catch(() => {});
    }
    return updated;
  });
  handleTrusted("config:setTheme", async (_ev, theme: ThemeMode) => {
    const updated = await agent.updateConfig({ theme });
    applyWindowTheme(getWindow(), updated.theme, updated.prismPalette);
  });

  // Auth & Binary
  handleTrusted("auth:getBinaryStatus", () => agent.getBinaryStatus());
  handleTrusted("auth:getStatus", () => agent.getAuthStatus());
  handleTrusted("auth:getQuotaStatus", (_ev, options?: { backendId?: string }) =>
    agent.getQuotaStatus(options),
  );
  handleTrusted(
    "auth:fetchOfficialQuota",
    (_ev, options?: { force?: boolean; backendId?: string }) => agent.fetchOfficialQuota(options),
  );
  handleTrusted("auth:openCliUsage", () => agent.openOfficialCliUsage());
  handleTrusted("auth:probeSystemKeychain", (ev) => {
    assertTrustedIpcSender(ev);
    return agent.probeSystemKeychainAccount();
  });
  handleTrusted(
    "auth:importSystemKeychain",
    (ev, options?: { createProfileName?: string | null }) => {
      assertTrustedIpcSender(ev);
      return agent.importSystemKeychainAccount(options);
    },
  );
  handleTrusted("auth:startOAuthLogin", (_ev, mode?: "oauth-personal" | "oauth-business") =>
    agent.startOAuthLogin(mode),
  );
  handleTrusted("auth:submitOAuthCode", (_ev, codeOrUrl: string) =>
    agent.submitOAuthCode(codeOrUrl),
  );
  handleTrusted("auth:cancelOAuthLogin", () => agent.cancelOAuthLogin());
  handleTrusted("auth:saveApiKey", (_ev, apiKey: string) => agent.saveApiKey(apiKey));
  handleTrusted(
    "auth:saveVertexConfig",
    (
      _ev,
      input: {
        vertexProject: string;
        vertexLocation: string;
        vertexCredentialsPath?: string | null;
      },
    ) => agent.saveVertexConfig(input),
  );
  handleTrusted("auth:pickCredentialsFile", async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [{ name: "JSON Credentials", extensions: ["json"] }],
          title: "Select Google Cloud Service Account JSON",
        })
      : await dialog.showOpenDialog({
          properties: ["openFile"],
          filters: [{ name: "JSON Credentials", extensions: ["json"] }],
          title: "Select Google Cloud Service Account JSON",
        });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  });
  handleTrusted("auth:logout", () => agent.logout());
  handleTrusted("auth:refreshModels", () => agent.refreshModels());

  // Multi-Profile Auth Instances
  handleTrusted("profiles:list", () => host.call("profile.list", {}));
  handleTrusted(
    "profiles:create",
    (
      _ev,
      input: {
        name: string;
        authMethod: AuthMethod;
        vertexProject?: string | null;
        vertexLocation?: string | null;
        vertexCredentialsPath?: string | null;
      },
    ) => host.call("profile.create", input),
  );
  handleTrusted(
    "profiles:update",
    async (
      _ev,
      input: {
        id: string;
        name?: string;
        authMethod?: AuthMethod;
        vertexProject?: string | null;
        vertexLocation?: string | null;
        vertexCredentialsPath?: string | null;
      },
    ) => {
      const updated = await host.call("profile.update", input);
      if (updated.isActive) {
        await agent.invalidateRuntimes();
      }
      return updated;
    },
  );
  handleTrusted("profiles:activate", async (_ev, id: string) => {
    const activated = await host.call("profile.activate", { id });
    await agent.invalidateRuntimes();
    recordAudit("auth", "profile.activate", `Activated auth profile: ${activated.name}`, {
      profileId: activated.id,
      authMethod: activated.authMethod,
    });
    return activated;
  });
  handleTrusted("profiles:delete", async (_ev, id: string) => {
    await agent.deleteProfile(id);
  });

  // Token Usage Stats
  handleTrusted("stats:tokenUsage", (_ev, days?: number) =>
    host.call("stats.tokenUsage", { days, tzOffsetMinutes: -new Date().getTimezoneOffset() }),
  );
  handleTrusted("stats:unifiedUsage", async (ev, days?: number) => {
    assertTrustedIpcSender(ev);
    const desktopDbStats = await host
      .call("stats.tokenUsage", { days, tzOffsetMinutes: -new Date().getTimezoneOffset() })
      .catch(() => null);
    return scanLocalAntigravityUsage({
      days,
      desktopDataDirs: Array.from(new Set([activeDataDir, defaultDataDir].filter(Boolean))),
      desktopDbStats,
    });
  });

  // --- Batch 8: Network Proxy (B8-NET-1) ---
  handleTrusted("network:validateProxy", (_ev, proxy: NetworkProxyConfig) =>
    host.call("network.validateProxy", {
      mode: proxy.mode,
      url: proxy.url,
      bypass: proxy.bypass,
    }),
  );
  handleTrusted("network:testProxy", async (_ev, proxy: NetworkProxyConfig) => {
    const validated = await host.call("network.validateProxy", {
      mode: proxy.mode,
      url: proxy.url,
      bypass: proxy.bypass,
    });
    if (!validated.ok) {
      return {
        ok: false,
        latencyMs: 0,
        message: validated.error ?? "Invalid proxy configuration.",
      };
    }
    return await testProxyConnectivity({
      mode: proxy.mode,
      url: validated.normalizedUrl,
      bypass: validated.bypass,
    });
  });
  handleTrusted(
    "network:applyProxy",
    async (_ev, proxy: NetworkProxyConfig, allowInsecureEndpoints?: boolean) => {
      const validated = await host.call("network.validateProxy", {
        mode: proxy.mode,
        url: proxy.url,
        bypass: proxy.bypass,
      });
      if (!validated.ok) {
        throw new Error(validated.error ?? "Invalid proxy configuration.");
      }
      const cleanProxy: NetworkProxyConfig = {
        mode: proxy.mode,
        url: validated.normalizedUrl,
        bypass: validated.bypass,
      };
      await applyElectronProxy(cleanProxy);
      const updated = await agent.updateConfig({
        networkProxy: cleanProxy,
        ...(allowInsecureEndpoints !== undefined ? { allowInsecureEndpoints } : {}),
      });
      await agent.invalidateRuntimes();
      diagnosticsLogger.log(
        "main",
        "info",
        `Updated network proxy (mode=${cleanProxy.mode}, url=${validated.maskedUrl || "none"})`,
      );
      recordAudit(
        "network",
        "proxy.apply",
        `Updated network proxy to ${cleanProxy.mode}${validated.maskedUrl ? ` (${validated.maskedUrl})` : ""}`,
        {
          mode: cleanProxy.mode,
          maskedUrl: validated.maskedUrl,
          allowInsecureEndpoints: updated.allowInsecureEndpoints,
        },
      );
      return updated;
    },
  );

  // --- Batch 8: Encrypted Config Vault & S3 Sync (B8-SYNC-1) ---
  handleTrusted("vaultSync:exportLocal", async (_ev, passphrase: string) => {
    const win = getWindow();
    const saveOpts = {
      title: "Export Encrypted Configuration Vault (.agyvault)",
      defaultPath: path.join(
        os.homedir(),
        `agy-desktop-${new Date().toISOString().slice(0, 10)}.agyvault`,
      ),
      filters: [{ name: "AGY Vault", extensions: ["agyvault", "json"] }],
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    await vaultSync.exportToFile(res.filePath, passphrase);
    recordAudit(
      "sync",
      "vault.export",
      `Exported encrypted configuration vault to ${path.basename(res.filePath)}`,
      {
        filePath: res.filePath,
      },
    );
    return { ok: true, filePath: res.filePath };
  });

  handleTrusted("vaultSync:inspectLocal", async (_ev, passphrase: string) => {
    const win = getWindow();
    const openOpts = {
      title: "Select Encrypted Configuration Vault (.agyvault)",
      properties: ["openFile"] as Array<"openFile">,
      filters: [{ name: "AGY Vault", extensions: ["agyvault", "json"] }],
    };
    const picked = win
      ? await dialog.showOpenDialog(win, openOpts)
      : await dialog.showOpenDialog(openOpts);
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    const filePath = picked.filePaths[0] ?? "";
    const envelope = vaultSync.parseEnvelopeFile(filePath);
    const { preview } = await vaultSync.decryptAndPreview(envelope, passphrase);
    return { ok: true, filePath, preview };
  });

  handleTrusted("vaultSync:restoreLocal", async (_ev, filePath: string, passphrase: string) => {
    const envelope = vaultSync.parseEnvelopeFile(filePath);
    const preview = await vaultSync.restoreFromEnvelope(envelope, passphrase);
    recordAudit(
      "sync",
      "vault.restore",
      `Restored configuration vault from ${path.basename(filePath)}`,
      {
        filePath,
        mcpCount: preview.mcpCount,
        subagentCount: preview.subagentCount,
        customModeCount: preview.customModeCount,
      },
    );
    return { ok: true, preview };
  });

  handleTrusted("vaultSync:getS3State", () => vaultSync.getS3State());
  handleTrusted(
    "vaultSync:saveS3Config",
    async (
      _ev,
      input: { config: S3SyncConfig; secretAccessKey?: string; clearSecret?: boolean },
    ) => {
      const state = await vaultSync.saveS3Config(input);
      recordAudit(
        "sync",
        "s3.config.save",
        `Updated S3 sync config (${input.config.bucket || "unset"})`,
        {
          endpoint: input.config.endpoint,
          bucket: input.config.bucket,
          region: input.config.region,
        },
      );
      return state;
    },
  );
  handleTrusted("vaultSync:testS3", () => vaultSync.testS3());
  handleTrusted("vaultSync:pushS3", async (_ev, passphrase: string) => {
    const res = await vaultSync.pushToS3(passphrase);
    recordAudit("sync", "s3.push", `Pushed encrypted vault to S3 (${res.objectKey})`, {
      objectKey: res.objectKey,
    });
    return res;
  });
  handleTrusted("vaultSync:pullS3", async (_ev, passphrase: string) => {
    const preview = await vaultSync.pullFromS3(passphrase);
    recordAudit("sync", "s3.pull", "Pulled and restored encrypted vault from S3", {
      mcpCount: preview.mcpCount,
      subagentCount: preview.subagentCount,
      customModeCount: preview.customModeCount,
    });
    return { ok: true, preview };
  });

  // --- Batch 8: Storage & Data Directory Relocation (B8-DATA-1) ---
  handleTrusted("storage:getInfo", (_ev, options?: { force?: boolean }) =>
    computeStorageInfoAsync(defaultDataDir, activeDataDir, options),
  );
  handleTrusted("storage:pickTargetDir", () =>
    pickFolderDialog("Select New Application Data Folder"),
  );
  handleTrusted("storage:relocate", async (_ev, targetDir: string) => {
    if (agent.listActiveSessionIds().length > 0) {
      throw new Error(
        "Cannot relocate application data while one or more agent sessions are running.",
      );
    }
    await host
      .call("audit.record", {
        category: "storage",
        action: "storage.relocate",
        summary: `Relocating application data directory to ${targetDir}`,
        detail: { from: activeDataDir, to: targetDir },
        severity: "warn",
      })
      .catch(() => {});
    await host.call("db.checkpoint", {}).catch(() => {});
    const res = await relocateDataDirAsync({
      defaultDataDir,
      currentDataDir: activeDataDir,
      targetDir,
    });
    diagnosticsLogger.log("main", "info", `Data directory relocated to ${res.newDataDir}`);
    return res;
  });
  handleTrusted("storage:resetToDefault", async () => {
    if (agent.listActiveSessionIds().length > 0) {
      throw new Error("Cannot reset data location while one or more agent sessions are running.");
    }
    const res = resetDataDirToDefault(defaultDataDir);
    invalidateStorageInfoCache();
    recordAudit("storage", "storage.reset", "Reset application data directory pointer to default", {
      defaultDataDir,
    });
    return res;
  });
  handleTrusted("storage:cleanupFragments", async (ev) => {
    assertTrustedIpcSender(ev);
    const activeIds = agent.listActiveSessionIds();
    const res = await cleanupStorageFragmentsAsync(activeDataDir, {
      protectSessionIds: activeIds,
    });
    recordAudit(
      "storage",
      "storage.cleanup_fragments",
      `Cleaned storage fragments: dirs=${res.removedDirs}, files=${res.removedFiles}, freedBytes=${res.freedBytes}`,
      {
        freedBytes: res.freedBytes,
        removedFiles: res.removedFiles,
        removedDirs: res.removedDirs,
        ...res.details,
      },
    );
    diagnosticsLogger.log(
      "main",
      "info",
      `Storage cleanup freed ${res.freedBytes} bytes (${res.removedDirs} dirs, ${res.removedFiles} files)`,
    );
    return res;
  });
  handleTrusted("storage:openDataDir", async () => {
    await shell.openPath(activeDataDir);
  });
  handleTrusted("storage:relaunch", () => {
    app.relaunch();
    app.quit();
  });

  // --- Batch 8: Diagnostics, Logs & Crash Dumps (B8-DIAG-1) ---
  const getCrashDirs = (): string[] => {
    const dirs: string[] = [path.join(activeDataDir, "crash-dumps")];
    try {
      dirs.push(app.getPath("crashDumps"));
    } catch {
      // ignore
    }
    return dirs;
  };

  handleTrusted("diagnostics:getSnapshot", () => ({
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? "",
    nodeVersion: process.versions.node ?? "",
    logsDir: diagnosticsLogger.logsDir,
    crashDumps: scanCrashDumps(getCrashDirs()),
  }));

  handleTrusted("diagnostics:readLogChannel", (_ev, channel: LogChannel, maxLines?: number) =>
    diagnosticsLogger.readChannel(channel, maxLines ?? 400),
  );

  handleTrusted("diagnostics:openLogsDir", async () => {
    await shell.openPath(diagnosticsLogger.logsDir);
  });

  handleTrusted("diagnostics:exportBundle", async () => {
    const [ping, cfg] = await Promise.all([
      host.call("host.ping", {}).catch(() => null),
      agent.getConfig().catch(() => null),
    ]);
    const storageInfo = await computeStorageInfoAsync(defaultDataDir, activeDataDir);
    const bundle = diagnosticsLogger.buildRedactedBundle(
      {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electronVersion: process.versions.electron ?? "",
        nodeVersion: process.versions.node ?? "",
        hostPing: ping,
        proxyMode: cfg?.networkProxy?.mode ?? "system",
        storage: storageInfo,
      },
      getCrashDirs(),
    );
    const win = getWindow();
    const saveOpts = {
      title: "Export Redacted Diagnostics Bundle",
      defaultPath: path.join(
        os.homedir(),
        `agy-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
      ),
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const res = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(res.filePath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
    return { ok: true, filePath: res.filePath };
  });
}
