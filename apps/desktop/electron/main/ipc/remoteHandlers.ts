import type { CloseBehavior, LauncherAction, RemoteHostAuthKind } from "@agy-desktop/shared";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";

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
  handleTrusted("lanWebUi:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.getStatusAsync(false);
  });
  handleTrusted("lanWebUi:start", async (ev, port?: number) => {
    assertTrustedIpcSender(ev);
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
  handleTrusted("lanWebUi:stop", async (ev) => {
    assertTrustedIpcSender(ev);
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
  handleTrusted("lanWebUi:refreshPairingCode", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.refreshPairingCode();
  });
  handleTrusted("lanWebUi:revokeDevice", (ev, deviceId: string) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.revokeDevice(deviceId);
  });
  handleTrusted("lanWebUi:revokeAll", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.revokeAll();
  });
  handleTrusted("lanWebUi:setQrTarget", (ev, url: string | null) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.setQrTarget(url);
  });
  handleTrusted("lanWebUi:startTunnel", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.startTunnel();
  });
  handleTrusted("lanWebUi:stopTunnel", (ev) => {
    assertTrustedIpcSender(ev);
    return lanWebUi.stopTunnel();
  });
  handleTrusted(
    "lanWebUi:updateSettings",
    async (
      ev,
      patch: {
        allowRemoteFullAccess?: boolean;
        push?: Partial<import("@agy-desktop/shared").RemotePushConfig>;
      },
    ) => {
      assertTrustedIpcSender(ev);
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
      ev,
      override?: {
        barkUrl?: string;
        webhookUrl?: string;
        webhookType?: "generic" | "dingtalk" | "wecom";
        webhookSecret?: string;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return lanWebUi.testPush(override);
    },
  );

  // --- Cloud Relay Login & Reverse Tunnel ---
  handleTrusted("relay:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) {
      throw new Error("Relay client not initialized");
    }
    return relayClient.getStatus();
  });
  handleTrusted(
    "relay:loginAndConnect",
    (
      ev,
      input: {
        relayUrl: string;
        username: string;
        password: string;
        hostName?: string;
        register?: boolean;
        autoConnect?: boolean;
      },
    ) => {
      assertTrustedIpcSender(ev);
      if (!relayClient) throw new Error("Relay client not initialized");
      return relayClient.loginAndConnect(input);
    },
  );
  handleTrusted("relay:connect", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.connect();
  });
  handleTrusted("relay:disconnect", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.disconnect();
  });
  handleTrusted("relay:logout", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.logout();
  });
  handleTrusted("relay:rotateE2eeKey", (ev) => {
    assertTrustedIpcSender(ev);
    if (!relayClient) throw new Error("Relay client not initialized");
    return relayClient.rotateE2eeKeyPair();
  });
  handleTrusted("relay:setRequireE2ee", (ev, requireE2ee: boolean) => {
    assertTrustedIpcSender(ev);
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
    (ev, input: { text: string; voice?: string; rate?: number }) => {
      assertTrustedIpcSender(ev);
      return voiceService.synthesizeSpeech(input);
    },
  );

  // --- Batch 9: SSH Remote Hosts & Remote Workspace (B9-SSH-1) ---
  handleTrusted("remoteHosts:list", (ev) => {
    assertTrustedIpcSender(ev);
    return remoteSsh.listHosts();
  });
  handleTrusted(
    "remoteHosts:create",
    async (
      ev,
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
      assertTrustedIpcSender(ev);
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
      ev,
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
      assertTrustedIpcSender(ev);
      const updated = await remoteSsh.updateHost(input);
      recordAudit("remote", "remote.host_update", `Updated SSH remote host "${updated.name}"`, {
        hostId: updated.id,
      });
      return updated;
    },
  );
  handleTrusted("remoteHosts:delete", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
    await remoteSsh.deleteHost(id);
    recordAudit(
      "remote",
      "remote.host_delete",
      `Deleted SSH remote host ${id}`,
      { hostId: id },
      "warn",
    );
  });
  handleTrusted("remoteHosts:probe", async (ev, id: string) => {
    assertTrustedIpcSender(ev);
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
  handleTrusted("remoteHosts:listRemoteDirs", (ev, id: string, remotePath?: string) => {
    assertTrustedIpcSender(ev);
    return remoteSsh.listRemoteDirs(id, remotePath);
  });
  handleTrusted(
    "remoteHosts:bindRemoteProject",
    async (ev, input: { remoteHostId: string; remotePath: string; name?: string }) => {
      assertTrustedIpcSender(ev);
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

  // Unified Two-Way IM Bot Gateway
  handleTrusted("bots:getConfig", (ev) => {
    assertTrustedIpcSender(ev);
    return botGateway.getConfig();
  });
  handleTrusted(
    "bots:updateConfig",
    (
      ev,
      patch: {
        telegram?: Partial<ReturnType<typeof botGateway.getConfig>["telegram"]>;
        feishu?: Partial<ReturnType<typeof botGateway.getConfig>["feishu"]>;
      },
    ) => {
      assertTrustedIpcSender(ev);
      return botGateway.updateConfig(patch);
    },
  );
  handleTrusted("bots:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    return botGateway.getStatus();
  });
  handleTrusted("bots:testChannel", (ev, kind: "feishu" | "telegram") => {
    assertTrustedIpcSender(ev);
    return botGateway.testChannel(kind);
  });

  // --- Headless Daemon & OS Autostart (Phase 4 / #2) ---
  handleTrusted("daemon:getStatus", (ev) => {
    assertTrustedIpcSender(ev);
    if (!deps.daemonRuntime) {
      throw new Error("Daemon runtime is not initialized");
    }
    return deps.daemonRuntime.getStatus();
  });
  handleTrusted("daemon:enterDaemonMode", async (ev) => {
    assertTrustedIpcSender(ev);
    if (!deps.daemonRuntime) {
      throw new Error("Daemon runtime is not initialized");
    }
    const status = await deps.daemonRuntime.enterDaemonMode();
    void onRefreshTray();
    return status;
  });
  handleTrusted("daemon:getAutostart", (ev) => {
    assertTrustedIpcSender(ev);
    if (!deps.autostartService) {
      throw new Error("Autostart service is not initialized");
    }
    return deps.autostartService.getStatus();
  });
  handleTrusted("daemon:setAutostart", (ev, input: { enabled: boolean; headless?: boolean }) => {
    assertTrustedIpcSender(ev);
    if (!deps.autostartService) {
      throw new Error("Autostart service is not initialized");
    }
    return deps.autostartService.setConfig(input);
  });
}
