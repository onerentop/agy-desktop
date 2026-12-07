import type { CloseBehavior, LauncherAction, RemoteHostAuthKind } from "@agy-desktop/shared";
import type { IpcHandlerContext } from "./context.ts";

export function registerRemoteHandlers(ctx: IpcHandlerContext): void {
  const {
    deps,
    host,
    agent,
    launcher,
    lanWebUi,
    relayClient,
    voiceService,
    remoteSsh,
    botGateway,
    handleTrusted,
    recordAudit,
    onRespondCloseRequest,
    onRefreshTray,
    onSyncTaskbarBadge,
  } = ctx;

  handleTrusted("notifications:list", (_ev, unreadOnly?: boolean, limit?: number) =>
    host.call("notification.list", { unreadOnly, limit }),
  );
  handleTrusted("notifications:markRead", async (_ev, id: string) => {
    const res = await host.call("notification.markRead", { id });
    void onSyncTaskbarBadge();
    return res;
  });
  handleTrusted("notifications:markAllRead", async () => {
    const res = await host.call("notification.markAllRead", {});
    void onSyncTaskbarBadge();
    return res;
  });
  handleTrusted("notifications:clear", async () => {
    const res = await host.call("notification.clear", {});
    void onSyncTaskbarBadge();
    return res;
  });
  handleTrusted(
    "native:respondCloseRequest",
    (
      _ev,
      input: {
        action: "tray" | "daemon" | "quit" | "cancel";
        remember?: boolean;
        behavior?: CloseBehavior;
      },
    ) => onRespondCloseRequest(input),
  );
  handleTrusted("native:getLauncherStatus", () => launcher.getStatus());
  handleTrusted("native:launcherExecute", (_ev, action: LauncherAction) => {
    launcher.execute(action);
  });
  handleTrusted("native:launcherHide", () => {
    launcher.hide();
  });
  handleTrusted("native:refreshTray", () => onRefreshTray());

  // --- Batch 9: LAN WebUI Control Plane (B9-LAN-1) ---
  handleTrusted("lanWebUi:getStatus", (_ev) => {
    return lanWebUi.getStatusAsync(false);
  });
  handleTrusted("lanWebUi:start", async (_ev, port?: number) => {
    const cfg = await agent.getConfig();
    const targetPort = port ?? cfg.lanWebUi?.port ?? 39393;
    const status = await lanWebUi.start(targetPort);
    await agent.updateConfig({
      lanWebUi: {
        enabled: true,
        port: status.port,
        allowRemoteFullAccess: cfg.lanWebUi?.allowRemoteFullAccess ?? false,
      },
    });
    return lanWebUi.getStatusAsync(false);
  });
  handleTrusted("lanWebUi:stop", async (_ev) => {
    const status = await lanWebUi.stop();
    const cfg = await agent.getConfig();
    await agent.updateConfig({
      lanWebUi: {
        enabled: false,
        port: cfg.lanWebUi?.port ?? 39393,
        allowRemoteFullAccess: cfg.lanWebUi?.allowRemoteFullAccess ?? false,
      },
    });
    return status;
  });
  handleTrusted("lanWebUi:refreshPairingCode", (_ev) => {
    return lanWebUi.refreshPairingCode();
  });
  handleTrusted("lanWebUi:revokeDevice", (_ev, deviceId: string) => {
    return lanWebUi.revokeDevice(deviceId);
  });
  handleTrusted("lanWebUi:revokeAll", (_ev) => {
    return lanWebUi.revokeAll();
  });
  handleTrusted("lanWebUi:setQrTarget", (_ev, url: string | null) => {
    return lanWebUi.setQrTarget(url);
  });
  handleTrusted("lanWebUi:startTunnel", (_ev) => {
    return lanWebUi.startTunnel();
  });
  handleTrusted("lanWebUi:stopTunnel", (_ev) => {
    return lanWebUi.stopTunnel();
  });
  handleTrusted(
    "lanWebUi:updateSettings",
    async (
      _ev,
      patch: {
        allowRemoteFullAccess?: boolean;
        push?: Partial<import("@agy-desktop/shared").RemotePushConfig>;
      },
    ) => {
      const cfg = await agent.getConfig();
      const nextAllow =
        patch?.allowRemoteFullAccess !== undefined
          ? Boolean(patch.allowRemoteFullAccess)
          : (cfg.lanWebUi?.allowRemoteFullAccess ?? false);
      if (patch?.push) {
        lanWebUi.setPushConfig(patch.push);
      }
      const status = lanWebUi.setAllowRemoteFullAccess(nextAllow);
      await agent.updateConfig({
        lanWebUi: {
          enabled: cfg.lanWebUi?.enabled ?? status.running,
          port: cfg.lanWebUi?.port ?? status.port,
          allowRemoteFullAccess: nextAllow,
          push: lanWebUi.getPushConfig(),
        },
      });
      return status;
    },
  );
  handleTrusted(
    "lanWebUi:testPush",
    async (
      _ev,
      override?: {
        barkUrl?: string;
        webhookUrl?: string;
        webhookType?: "generic" | "dingtalk" | "wecom";
        webhookSecret?: string;
      },
    ) => {
      return lanWebUi.testPush(override);
    },
  );

  // --- Cloud Relay Login & Reverse Tunnel ---
  handleTrusted("relay:getStatus", (_ev) => {
    if (!relayClient) {
      throw new Error("Relay client not initialized");
    }
    return relayClient.getStatus();
  });
  handleTrusted(
    "relay:loginAndConnect",
    (
      _ev,
      input: {
        relayUrl: string;
        username: string;
        password: string;
        hostName?: string;
        register?: boolean;
        autoConnect?: boolean;
      },
    ) => {
      if (!relayClient) throw new Error("Relay client not initialized");
      return relayClient.loginAndConnect(input);
    },
  );
  handleTrusted("relay:connect", (_ev) => {
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.connect();
  });
  handleTrusted("relay:disconnect", (_ev) => {
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.disconnect();
  });
  handleTrusted("relay:logout", (_ev) => {
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.logout();
  });
  handleTrusted("relay:rotateE2eeKey", (_ev) => {
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.rotateE2eeKeyPair();
  });
  handleTrusted("relay:setRequireE2ee", (_ev, requireE2ee: boolean) => {
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.setRequireE2ee(requireE2ee);
  });

  // --- Batch 9: Voice Dictation & Local/Custom STT (B9-VOICE-1) ---
  handleTrusted("voice:getSecretState", () => voiceService.getSecretState());
  handleTrusted("voice:saveApiKey", (_ev, apiKey: string) => voiceService.saveApiKey(apiKey));
  handleTrusted("voice:clearApiKey", () => voiceService.clearApiKey());
  handleTrusted("voice:listModels", () => voiceService.listModels());
  handleTrusted("voice:downloadModel", (_ev, modelId: string) =>
    voiceService.downloadModel(modelId),
  );
  handleTrusted("voice:cancelDownload", (_ev, modelId: string) => {
    voiceService.cancelDownload(modelId);
  });
  handleTrusted("voice:deleteModel", (_ev, modelId: string) => voiceService.deleteModel(modelId));
  handleTrusted(
    "voice:transcribe",
    (_ev, input: { audioBase64: string; mimeType: string; language?: string }) =>
      voiceService.transcribe(input),
  );
  handleTrusted(
    "voice:synthesizeSpeech",
    (_ev, input: { text: string; voice?: string; rate?: number }) => {
      return voiceService.synthesizeSpeech(input);
    },
  );

  // --- Batch 9: SSH Remote Hosts & Remote Workspace (B9-SSH-1) ---
  handleTrusted("remoteHosts:list", (_ev) => {
    return remoteSsh.listHosts();
  });
  handleTrusted(
    "remoteHosts:create",
    async (
      _ev,
      input: {
        name: string;
        host: string;
        port?: number;
        username: string;
        authKind: RemoteHostAuthKind;
        identityFile?: string | null;
        password?: string;
      },
    ) => {
      const created = await remoteSsh.createHost(input);
      recordAudit(
        "remote",
        "remote.host_create",
        `Added SSH remote host "${created.name}" (${created.username}@${created.host}:${created.port})`,
        { hostId: created.id, host: created.host, port: created.port },
      );
      return created;
    },
  );
  handleTrusted(
    "remoteHosts:update",
    async (
      _ev,
      input: {
        id: string;
        name?: string;
        host?: string;
        port?: number;
        username?: string;
        authKind?: RemoteHostAuthKind;
        identityFile?: string | null;
        password?: string;
        clearPassword?: boolean;
      },
    ) => {
      const updated = await remoteSsh.updateHost(input);
      recordAudit("remote", "remote.host_update", `Updated SSH remote host "${updated.name}"`, {
        hostId: updated.id,
      });
      return updated;
    },
  );
  handleTrusted("remoteHosts:delete", async (_ev, id: string) => {
    await remoteSsh.deleteHost(id);
    recordAudit(
      "remote",
      "remote.host_delete",
      `Deleted SSH remote host ${id}`,
      { hostId: id },
      "warn",
    );
  });
  handleTrusted("remoteHosts:probe", async (_ev, id: string) => {
    const res = await remoteSsh.probeHost(id);
    recordAudit(
      "remote",
      "remote.host_probe",
      `Probed SSH host "${res.host.name}": ${res.ok ? "ok" : "failed"}`,
      { hostId: id, ok: res.ok, latencyMs: res.latencyMs },
      res.ok ? "info" : "warn",
    );
    return res;
  });
  handleTrusted("remoteHosts:listRemoteDirs", (_ev, id: string, remotePath?: string) => {
    return remoteSsh.listRemoteDirs(id, remotePath);
  });
  handleTrusted(
    "remoteHosts:bindRemoteProject",
    async (_ev, input: { remoteHostId: string; remotePath: string; name?: string }) => {
      const proj = await remoteSsh.bindRemoteProject(input);
      recordAudit(
        "remote",
        "remote.bind_project",
        `Bound remote workspace "${proj.name}" (${input.remotePath})`,
        { projectId: proj.id, remoteHostId: input.remoteHostId, remotePath: input.remotePath },
      );
      return proj;
    },
  );
  handleTrusted(
    "remoteHosts:writeFile",
    async (_ev, input: { id?: string; hostId?: string; remotePath: string; content: string }) => {
      const targetId = (input?.id ?? input?.hostId ?? "").trim();
      const res = await remoteSsh.writeRemoteFile(
        targetId,
        input?.remotePath ?? "",
        input?.content ?? "",
      );
      recordAudit(
        "remote",
        "remote.write_file",
        `Wrote remote file "${input?.remotePath ?? ""}" on host ${targetId}: ${res.ok ? "ok" : "failed"}`,
        { hostId: targetId, remotePath: input?.remotePath ?? "", ok: res.ok },
        res.ok ? "info" : "warn",
      );
      return res;
    },
  );
  handleTrusted(
    "remoteHosts:bootstrapServer",
    async (_ev, input: { id?: string; hostId?: string; port?: number }) => {
      const targetId = (input?.id ?? input?.hostId ?? "").trim();
      const res = await remoteSsh.bootstrapRemoteAgyServer(targetId, { port: input?.port });
      recordAudit(
        "remote",
        "remote.bootstrap_server",
        `Bootstrapped remote agy-server on host ${targetId}: ${res.ok ? "ok" : "failed"}`,
        { hostId: targetId, port: input?.port ?? null, ok: res.ok, endpoint: res.endpoint ?? null },
        res.ok ? "info" : "warn",
      );
      return res;
    },
  );

  // Unified Two-Way IM Bot Gateway
  handleTrusted("bots:getConfig", (_ev) => {
    return botGateway.getConfig();
  });
  handleTrusted(
    "bots:updateConfig",
    (
      _ev,
      patch: {
        telegram?: Partial<ReturnType<typeof botGateway.getConfig>["telegram"]>;
        feishu?: Partial<ReturnType<typeof botGateway.getConfig>["feishu"]>;
      },
    ) => {
      return botGateway.updateConfig(patch);
    },
  );
  handleTrusted("bots:getStatus", (_ev) => {
    return botGateway.getStatus();
  });
  handleTrusted("bots:testChannel", (_ev, kind: "feishu" | "telegram") => {
    return botGateway.testChannel(kind);
  });

  // --- Headless Daemon & OS Autostart (Phase 4 / #2) ---
  handleTrusted("daemon:getStatus", (_ev) => {
    if (!deps.daemonRuntime) {
      throw new Error("Daemon runtime is not initialized");
    }
    return deps.daemonRuntime.getStatus();
  });
  handleTrusted("daemon:enterDaemonMode", async (_ev) => {
    if (!deps.daemonRuntime) {
      throw new Error("Daemon runtime is not initialized");
    }
    const status = await deps.daemonRuntime.enterDaemonMode();
    void onRefreshTray();
    return status;
  });
  handleTrusted("daemon:getAutostart", (_ev) => {
    if (!deps.autostartService) {
      throw new Error("Autostart service is not initialized");
    }
    return deps.autostartService.getStatus();
  });
  handleTrusted("daemon:setAutostart", (_ev, input: { enabled: boolean; headless?: boolean }) => {
    if (!deps.autostartService) {
      throw new Error("Autostart service is not initialized");
    }
    return deps.autostartService.setConfig(input);
  });
}
