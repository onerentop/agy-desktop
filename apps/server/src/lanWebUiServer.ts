import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type {
  AcpNormalizedEvent,
  AttachmentInput,
  ComputerGrantNeededEvent,
  ComputerPolicyChangedEvent,
  ComputerUsePolicyState,
  LanWebUiStatus,
  RemotePushConfig,
  TailscaleStatus,
} from "@agy-desktop/shared";
import type { ControlPlaneRouter } from "./controlPlaneRouter.ts";
import { AuthAndRateLimitController } from "./lanWebUi/authAndRateLimit.ts";
import { DeviceAndPushStore } from "./lanWebUi/deviceAndPushStore.ts";
import { handleLanWebUiRequest } from "./lanWebUi/httpRouter.ts";
import type {
  LanWebUiDelegate,
  LanWebUiServerOptions,
  RemotePreviewTarget,
  RemoteSkillSummary,
} from "./lanWebUi/types.ts";
import { generateQrSvg } from "./qrCodeSvg.ts";
import { normalizeAllowedCorsOrigins, type StoredDevice, sendJson } from "./remote/httpHelpers.ts";
import { type MobileWebHostingConfig, resolveMobileWebHosting } from "./remote/mobileWebHosting.ts";
import { RemoteSseManager } from "./remote/sseManager.ts";
import {
  buildRemoteAccessEndpoints,
  CloudflareTunnelController,
  classifyNetworkAddresses,
  detectTailscaleInfo,
  listLanIpv4Addresses,
} from "./remoteNetwork.ts";

export type { LanWebUiDelegate, LanWebUiServerOptions, RemotePreviewTarget, RemoteSkillSummary };
export { listLanIpv4Addresses };

export class LanWebUiServer {
  private readonly delegate: LanWebUiDelegate;
  private readonly tunnelController: CloudflareTunnelController;

  private server: http.Server | null = null;
  private boundPort = 39393;
  private remoteAttachments = new Map<
    string,
    { deviceId: string; attachment: AttachmentInput; createdAt: number }
  >();
  private readonly sseManager = new RemoteSseManager();
  /** Exposed for internal diagnostics/tests observing active SSE client handles. */
  readonly sseClients = this.sseManager.clients;
  private readonly mobileWebHosting: MobileWebHostingConfig;
  private readonly allowedCorsOrigins: Set<string>;
  private readonly requestMiddleware?: (
    req: IncomingMessage,
    res: ServerResponse,
  ) => boolean | Promise<boolean>;
  private controlPlaneRouter: ControlPlaneRouter | null = null;
  private botInboundHandler?: (
    kind: "feishu" | "telegram",
    payload: unknown,
  ) => Promise<{ ok: boolean; challenge?: string; ignored?: string }>;
  private botWebhookHandler?: (input: {
    triggerId: string;
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
  }) =>
    | Promise<{ status: number; body: Record<string, unknown> }>
    | { status: number; body: Record<string, unknown> };
  private agentCardHandler?: (input: {
    botId: string | null;
    catalog: boolean;
    baseUrl: string;
  }) => Promise<unknown> | unknown;
  private inFlightApprovals = new Set<string>();
  private inFlightWorkspaceOps = new Set<string>();
  private lastError: string | null = null;
  private selectedQrUrl: string | null = null;
  private allowRemoteFullAccessFlag = false;
  private tailscaleStatus: TailscaleStatus = {
    installed: false,
    connected: false,
    ip: null,
    magicDnsName: null,
  };
  private pendingComputerGrantPrompt: ComputerGrantNeededEvent | null = null;
  private lastComputerActionLabel: string | null = null;

  private readonly store: DeviceAndPushStore;
  private readonly auth: AuthAndRateLimitController;

  /** Exposed for internal diagnostics/tests inspecting pairing brute-force windows. */
  get pairFailuresByIp(): Map<string, { count: number; windowStart: number; lockedUntil: number }> {
    return this.auth.pairFailuresByIp;
  }

  constructor(options: LanWebUiServerOptions) {
    this.delegate = options;
    this.allowRemoteFullAccessFlag = Boolean(options.allowRemoteFullAccess);
    this.tunnelController = options.tunnelController ?? new CloudflareTunnelController();
    this.mobileWebHosting = resolveMobileWebHosting({
      mobileWebDistDir: options.mobileWebDistDir,
      preferMobileWebDist: options.preferMobileWebDist,
      desktopWebDistDir: options.desktopWebDistDir,
    });
    this.allowedCorsOrigins = normalizeAllowedCorsOrigins(options.allowedOrigins);
    this.requestMiddleware = options.requestMiddleware;
    this.store = new DeviceAndPushStore({
      devicesFilePath: options.devicesFilePath,
      delegate: this.delegate,
      sseManager: this.sseManager,
      pushConfig: options.pushConfig,
      pushFetchImpl: options.pushFetchImpl,
    });
    this.auth = new AuthAndRateLimitController({
      store: this.store,
      sseManager: this.sseManager,
      tunnelController: this.tunnelController,
      allowedCorsOrigins: this.allowedCorsOrigins,
      delegate: this.delegate,
      getBoundPort: () => this.boundPort,
      getTailscaleStatus: () => this.tailscaleStatus,
    });
    this.refreshTailscaleFromInterfacesSync();
  }

  setControlPlaneRouter(router: ControlPlaneRouter | null): void {
    this.controlPlaneRouter = router;
  }

  setBotInboundHandler(
    handler: (
      kind: "feishu" | "telegram",
      payload: unknown,
    ) => Promise<{ ok: boolean; challenge?: string; ignored?: string }>,
  ): void {
    this.botInboundHandler = handler;
  }

  setBotWebhookHandler(
    handler: (input: {
      triggerId: string;
      headers: Record<string, string | string[] | undefined>;
      rawBody: string;
    }) =>
      | Promise<{ status: number; body: Record<string, unknown> }>
      | { status: number; body: Record<string, unknown> },
  ): void {
    this.botWebhookHandler = handler;
  }

  setAgentCardHandler(
    handler: (input: {
      botId: string | null;
      catalog: boolean;
      baseUrl: string;
    }) => Promise<unknown> | unknown,
  ): void {
    this.agentCardHandler = handler;
  }

  private refreshTailscaleFromInterfacesSync(): void {
    const classified = classifyNetworkAddresses();
    if (!this.tailscaleStatus.ip && classified.tailscaleIps[0]) {
      this.tailscaleStatus = {
        ...this.tailscaleStatus,
        connected: true,
        ip: classified.tailscaleIps[0],
      };
    }
  }

  async refreshNetworkDiscovery(force = false): Promise<void> {
    const [ts] = await Promise.all([
      detectTailscaleInfo({ force }).catch(() => this.tailscaleStatus),
      this.tunnelController.detectCloudflared(force).catch(() => ({ available: false })),
    ]);
    this.tailscaleStatus = ts;
  }

  isRemoteFullAccessAllowed(): boolean {
    if (this.delegate.isRemoteFullAccessAllowed) {
      return this.delegate.isRemoteFullAccessAllowed();
    }
    return this.allowRemoteFullAccessFlag;
  }

  setAllowRemoteFullAccess(allowed: boolean, options?: { audit?: boolean }): LanWebUiStatus {
    this.allowRemoteFullAccessFlag = Boolean(allowed);
    if (options?.audit !== false) {
      this.delegate.onAudit?.(
        "lan.update_settings",
        `Updated LAN WebUI allowRemoteFullAccess=${this.allowRemoteFullAccessFlag}`,
        { allowRemoteFullAccess: this.allowRemoteFullAccessFlag },
        this.allowRemoteFullAccessFlag ? "warn" : "info",
      );
    }
    return this.getStatus();
  }

  getPushConfig(): RemotePushConfig {
    return this.store.getPushConfig();
  }

  /**
   * Returns a redacted push config safe for remote/mobile HTTP clients without exposing webhookSecret.
   */
  getPublicPushConfig(): RemotePushConfig & { hasWebhookSecret: boolean } {
    return this.store.getPublicPushConfig();
  }

  setPushConfig(patch: Partial<RemotePushConfig>, options?: { audit?: boolean }): RemotePushConfig {
    return this.store.setPushConfig(patch, options);
  }

  async testPush(
    override?:
      | string
      | {
          barkUrl?: string;
          webhookUrl?: string;
          webhookType?: "generic" | "dingtalk" | "wecom";
          webhookSecret?: string;
          ntfyUrl?: string;
          ntfyToken?: string;
          privacySilentMode?: boolean;
        },
  ): Promise<{ ok: boolean; error?: string }> {
    return this.store.testPush(override);
  }

  setQrTarget(url: string | null): LanWebUiStatus {
    if (typeof url !== "string" || !url.trim()) {
      this.selectedQrUrl = null;
      return this.getStatus();
    }
    const candidate = url.trim();
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        this.selectedQrUrl = candidate;
      }
    } catch {
      // Ignore malformed QR target URLs
    }
    return this.getStatus();
  }

  async startTunnel(): Promise<LanWebUiStatus> {
    if (!this.server?.listening) {
      return this.getStatus();
    }
    const state = await this.tunnelController.start(this.boundPort);
    if (state.status === "running" && state.publicUrl) {
      this.selectedQrUrl = state.publicUrl;
      this.delegate.onAudit?.(
        "lan.tunnel_start",
        `Started Cloudflare Quick Tunnel at ${state.publicUrl}`,
        { publicUrl: state.publicUrl, port: this.boundPort },
        "info",
      );
    } else if (state.status === "error") {
      this.delegate.onAudit?.(
        "lan.tunnel_error",
        `Cloudflare Quick Tunnel failed: ${state.error ?? "unknown"}`,
        { error: state.error, port: this.boundPort },
        "warn",
      );
    }
    return this.getStatus();
  }

  async stopTunnel(): Promise<LanWebUiStatus> {
    const prevUrl = this.tunnelController.getState().publicUrl;
    await this.tunnelController.stop();
    if (prevUrl && this.selectedQrUrl === prevUrl) {
      this.selectedQrUrl = null;
    }
    if (prevUrl) {
      // Rotate pairing code when shutting down a public tunnel
      if (this.server?.listening) {
        this.auth.generatePairingCode();
      }
      this.delegate.onAudit?.(
        "lan.tunnel_stop",
        "Stopped Cloudflare Quick Tunnel and rotated pairing code",
        { previousUrl: prevUrl },
        "info",
      );
    }
    return this.getStatus();
  }

  private listDirectAccessUrls(): string[] {
    if (!this.server?.listening) {
      return [];
    }
    const classified = classifyNetworkAddresses();
    const out: string[] = [];
    const seen = new Set<string>();
    const pushUrl = (ip: string | null | undefined) => {
      const trimmed = typeof ip === "string" ? ip.trim() : "";
      if (!trimmed) return;
      const url = `http://${trimmed}:${this.boundPort}`;
      if (seen.has(url)) return;
      seen.add(url);
      out.push(url);
    };
    for (const ip of classified.lanIps) {
      pushUrl(ip);
    }
    for (const ip of classified.tailscaleIps) {
      pushUrl(ip);
    }
    if (this.tailscaleStatus.connected && this.tailscaleStatus.ip) {
      pushUrl(this.tailscaleStatus.ip);
    }
    return out.slice(0, 6);
  }

  getStatus(): LanWebUiStatus {
    const running = Boolean(this.server?.listening);
    if (running && (!this.auth.pairingCode || (this.auth.pairingExpiresAt ?? 0) <= Date.now())) {
      this.auth.generatePairingCode();
    }
    const classified = classifyNetworkAddresses();
    const tunnelState = this.tunnelController.getState();
    const endpoints = running
      ? buildRemoteAccessEndpoints({
          port: this.boundPort,
          classified,
          tailscale: this.tailscaleStatus,
          tunnel: tunnelState,
        })
      : [];
    const addrs = running ? listLanIpv4Addresses() : [];
    const urls = addrs.map((ip) => `http://${ip}:${this.boundPort}`);
    const primaryUrl = urls[0] ?? null;

    const validSelected =
      this.selectedQrUrl && endpoints.some((ep) => ep.url === this.selectedQrUrl)
        ? this.selectedQrUrl
        : (endpoints[0]?.url ?? primaryUrl);

    const qrTarget =
      running && validSelected && this.auth.pairingCode
        ? `${validSelected}/#code=${this.auth.pairingCode}`
        : validSelected;
    const qrSvg = qrTarget ? generateQrSvg(qrTarget) : null;

    const pairedDevices = this.store.buildPairedDevicesSnapshot();

    return {
      running,
      port: this.boundPort,
      urls,
      primaryUrl,
      pairingCode: running ? this.auth.pairingCode : null,
      pairingExpiresAt: running ? this.auth.pairingExpiresAt : null,
      qrSvg,
      pairedDevices,
      error: this.lastError,
      activeConnections: this.sseManager.size,
      endpoints,
      tailscale: { ...this.tailscaleStatus },
      tunnel: tunnelState,
      selectedQrUrl: validSelected,
      allowRemoteFullAccess: this.isRemoteFullAccessAllowed(),
      pushConfig: this.store.getPublicPushConfig(),
    };
  }

  async getStatusAsync(forceNetworkRefresh = false): Promise<LanWebUiStatus> {
    await this.refreshNetworkDiscovery(forceNetworkRefresh);
    return this.getStatus();
  }

  refreshPairingCode(): LanWebUiStatus {
    this.auth.generatePairingCode();
    this.delegate.onAudit?.(
      "lan.refresh_code",
      "Refreshed LAN WebUI pairing code",
      { port: this.boundPort },
      "info",
    );
    return this.getStatus();
  }

  async start(port = 39393): Promise<LanWebUiStatus> {
    if (this.server?.listening) {
      if (port === 0 || port === this.boundPort) {
        return this.getStatus();
      }
      await this.stop();
    }
    this.lastError = null;
    const server = http.createServer((req, res) => {
      void (async () => {
        if (this.requestMiddleware) {
          const handled = await this.requestMiddleware(req, res);
          if (handled || res.writableEnded) {
            return;
          }
        }
        await this.handleRequest(req, res);
      })();
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", (err) => {
        this.lastError = err.message;
        reject(err);
      });
      server.listen(port, "0.0.0.0", () => {
        resolve();
      });
    });

    const address = server.address();
    this.boundPort =
      address && typeof address === "object" && typeof address.port === "number"
        ? address.port
        : port;
    this.server = server;
    this.auth.generatePairingCode();

    this.sseManager.startHeartbeat(20_000);

    // Refresh Tailscale & cloudflared availability in background without delaying start()
    void this.refreshNetworkDiscovery(false).catch(() => {});

    this.delegate.onAudit?.(
      "lan.start",
      `Started LAN WebUI server on port ${this.boundPort}`,
      { port: this.boundPort },
      "info",
    );
    return this.getStatus();
  }

  async stop(): Promise<LanWebUiStatus> {
    this.sseManager.stopHeartbeat();
    await this.tunnelController.stop().catch(() => {});
    this.sseManager.clearAll();
    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 1_500);
        timer.unref?.();
        try {
          (srv as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
        } catch {
          // ignore
        }
        srv.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      this.delegate.onAudit?.("lan.stop", "Stopped LAN WebUI server", { port: this.boundPort });
    }
    return this.getStatus();
  }

  revokeDevice(deviceId: string): LanWebUiStatus {
    this.store.revokeDevice(deviceId, (id) => this.auth.clearWriteRateForDevice(id));
    return this.getStatus();
  }

  revokeAll(): LanWebUiStatus {
    this.store.revokeAll(() => this.auth.clearAllWriteRates());
    return this.getStatus();
  }

  restoreRelayDevice(deviceId?: string): LanWebUiStatus {
    this.store.restoreRelayDevice(deviceId);
    return this.getStatus();
  }

  broadcastEvent(event: AcpNormalizedEvent): void {
    void this.store.dispatchPushForEvent(event).catch(() => {});
    this.sseManager.broadcastAgyEvent(event);
  }

  broadcastControlPlaneEvent(channel: string, payload: unknown): void {
    this.sseManager.broadcastControlPlaneEvent(channel, payload);
  }

  private isComputerGrantEffectivelyActive(
    policy: ComputerUsePolicyState | null | undefined,
  ): boolean {
    const grant = policy?.activeGrant;
    return Boolean(
      policy?.enabled &&
        grant &&
        !grant.revoked &&
        grant.expiresAt > Date.now() &&
        grant.stepsUsed < grant.maxSteps,
    );
  }

  broadcastComputerPolicyChanged(ev: ComputerPolicyChangedEvent): void {
    if (ev.lastActionLabel !== undefined) {
      this.lastComputerActionLabel = ev.lastActionLabel ?? null;
    }
    if (this.isComputerGrantEffectivelyActive(ev.policy)) {
      this.pendingComputerGrantPrompt = null;
    }
    this.sseManager.broadcastAgyEvent({ type: "computer_policy_changed", ...ev });
    this.broadcastControlPlaneEvent("computer:policyChanged", ev);
  }

  broadcastComputerGrantNeeded(ev: ComputerGrantNeededEvent): void {
    this.pendingComputerGrantPrompt = ev;
    void this.store.dispatchPushForComputerGrant(ev).catch(() => {});
    this.sseManager.broadcastAgyEvent({ type: "computer_grant_needed", ...ev });
    this.broadcastControlPlaneEvent("computer:grantNeeded", ev);
  }

  broadcastTerminalEvent(
    ev:
      | { type: "terminal_data"; id: string; chunk: string; seq?: number }
      | { type: "terminal_exit"; id: string; exitCode: number | null },
  ): void {
    this.sseManager.broadcastAgyEvent(ev);
  }

  getRelayBridgeCredentials(): { port: number; token: string } | null {
    if (!this.server?.listening) return null;
    return { port: this.boundPort, token: this.store.relayBridgeToken };
  }

  private rejectFullAccessIfDisabled(
    res: ServerResponse,
    device: StoredDevice,
    action: string,
  ): boolean {
    if (this.isRemoteFullAccessAllowed()) return false;
    this.delegate.onAudit?.(
      "lan.permission_escalation_blocked",
      `Blocked remote full-access escalation by "${device.label}" on ${action}`,
      { deviceId: device.id, action },
      "warn",
    );
    sendJson(res, 403, {
      error: "Remote escalation to full-access is disabled in Desktop Settings",
    });
    return true;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    await handleLanWebUiRequest(req, res, {
      boundPort: this.boundPort,
      delegate: this.delegate,
      store: this.store,
      auth: this.auth,
      sseManager: this.sseManager,
      mobileWebHosting: this.mobileWebHosting,
      allowedCorsOrigins: this.allowedCorsOrigins,
      controlPlaneRouter: this.controlPlaneRouter,
      botInboundHandler: this.botInboundHandler,
      botWebhookHandler: this.botWebhookHandler,
      agentCardHandler: this.agentCardHandler,
      remoteAttachments: this.remoteAttachments,
      inFlightApprovals: this.inFlightApprovals,
      inFlightWorkspaceOps: this.inFlightWorkspaceOps,
      isRemoteFullAccessAllowed: () => this.isRemoteFullAccessAllowed(),
      rejectFullAccessIfDisabled: (targetRes, dev, action) =>
        this.rejectFullAccessIfDisabled(targetRes, dev, action),
      listDirectAccessUrls: () => this.listDirectAccessUrls(),
      revokeDevice: (deviceId) => {
        this.revokeDevice(deviceId);
      },
      getPendingComputerGrantPrompt: () => this.pendingComputerGrantPrompt,
      setPendingComputerGrantPrompt: (ev) => {
        this.pendingComputerGrantPrompt = ev;
      },
      getLastComputerActionLabel: () => this.lastComputerActionLabel,
      setLastComputerActionLabel: (label) => {
        this.lastComputerActionLabel = label;
      },
      isComputerGrantEffectivelyActive: (policy) => this.isComputerGrantEffectivelyActive(policy),
    });
  }
}
