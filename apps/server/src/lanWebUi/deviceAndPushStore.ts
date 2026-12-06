import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type {
  AcpNormalizedEvent,
  ComputerGrantNeededEvent,
  LanPairedDevice,
  RemotePushConfig,
} from "@agy-desktop/shared";
import {
  deriveRelayDeviceLabel,
  extractRelayClientIp,
  MAX_RELAY_DEVICES,
  RELAY_DEVICE_IDLE_TTL_MS,
  readSingleHeader,
  type StoredDevice,
  sanitizeRelayDeviceId,
  sanitizeRelayDeviceName,
  sha256Buf,
} from "../remote/httpHelpers.ts";
import type { RemoteSseManager } from "../remote/sseManager.ts";
import {
  DEFAULT_REMOTE_PUSH_CONFIG,
  normalizeBarkEndpoint,
  normalizeNtfyEndpoint,
  RemotePushService,
} from "../remotePushService.ts";
import type { LanWebUiDelegate } from "./types.ts";

export interface RelayClientIdentity {
  id: string;
  label: string;
  explicitName: string;
  derivedLabel: string;
  userAgent: string;
  clientIp: string;
}

export class DeviceAndPushStore {
  readonly devices = new Map<string, StoredDevice>();
  readonly relayDevices = new Map<string, StoredDevice>();
  readonly revokedRelayDeviceIds = new Set<string>();
  revokedAllRelayBefore = 0;

  readonly relayBridgeToken = crypto.randomBytes(32).toString("hex");
  readonly relayBridgeDevice: StoredDevice = {
    id: "relay-cloud-bridge",
    label: "Cloud Relay",
    userAgent: "AGY Cloud Relay",
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    tokenHash: sha256Buf(this.relayBridgeToken),
  };

  private readonly devicesFilePath?: string;
  private readonly delegate: LanWebUiDelegate;
  private readonly sseManager: RemoteSseManager;
  private pushConfig: RemotePushConfig = { ...DEFAULT_REMOTE_PUSH_CONFIG };
  private readonly pushService: RemotePushService;

  constructor(options: {
    devicesFilePath?: string;
    delegate: LanWebUiDelegate;
    sseManager: RemoteSseManager;
    pushConfig?: Partial<RemotePushConfig>;
    pushFetchImpl?: typeof fetch;
  }) {
    this.devicesFilePath = options.devicesFilePath;
    this.delegate = options.delegate;
    this.sseManager = options.sseManager;
    if (options.pushConfig) {
      this.pushConfig = {
        ...DEFAULT_REMOTE_PUSH_CONFIG,
        ...options.pushConfig,
      };
    }
    this.pushService = new RemotePushService({ fetchImpl: options.pushFetchImpl });
    this.loadPersistedDevices();
  }

  loadPersistedDevices(): void {
    if (!this.devicesFilePath || !fs.existsSync(this.devicesFilePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.devicesFilePath, "utf8")) as Array<{
        id: string;
        label: string;
        userAgent?: string;
        pairedAt: number;
        lastSeenAt: number;
        lastIp?: string;
        tokenHashHex: string;
      }>;
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (
          typeof item?.id === "string" &&
          typeof item.label === "string" &&
          typeof item.tokenHashHex === "string" &&
          /^[0-9a-f]{64}$/i.test(item.tokenHashHex)
        ) {
          this.devices.set(item.id, {
            id: item.id,
            label: item.label,
            userAgent: typeof item.userAgent === "string" ? item.userAgent : "",
            pairedAt: typeof item.pairedAt === "number" ? item.pairedAt : Date.now(),
            lastSeenAt: typeof item.lastSeenAt === "number" ? item.lastSeenAt : Date.now(),
            lastIp: typeof item.lastIp === "string" ? item.lastIp : undefined,
            tokenHash: Buffer.from(item.tokenHashHex, "hex"),
          });
        }
      }
    } catch {
      // Ignore corrupt file; start with empty device set
    }
  }

  persistDevices(): void {
    if (!this.devicesFilePath) return;
    try {
      const dir = path.dirname(this.devicesFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const serialized = Array.from(this.devices.values()).map((d) => ({
        id: d.id,
        label: d.label,
        userAgent: d.userAgent,
        pairedAt: d.pairedAt,
        lastSeenAt: d.lastSeenAt,
        ...(d.lastIp ? { lastIp: d.lastIp } : {}),
        tokenHashHex: d.tokenHash.toString("hex"),
      }));
      const content = `${JSON.stringify(serialized, null, 2)}\n`;
      const tmpPath = `${this.devicesFilePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
      try {
        fs.renameSync(tmpPath, this.devicesFilePath);
      } catch {
        fs.writeFileSync(this.devicesFilePath, content, { encoding: "utf8", mode: 0o600 });
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    } catch {
      // Non-fatal
    }
  }

  pruneRelayDevices(now = Date.now()): void {
    const activeIds = this.sseManager.getActiveDeviceIds();
    for (const [id, dev] of this.relayDevices.entries()) {
      if (!activeIds.has(id) && now - dev.lastSeenAt > RELAY_DEVICE_IDLE_TTL_MS) {
        this.relayDevices.delete(id);
      }
    }
    if (this.relayDevices.size <= MAX_RELAY_DEVICES) return;
    const candidates = Array.from(this.relayDevices.values()).sort((a, b) => {
      const aActive = activeIds.has(a.id) ? 1 : 0;
      const bActive = activeIds.has(b.id) ? 1 : 0;
      if (aActive !== bActive) return aActive - bActive;
      return a.lastSeenAt - b.lastSeenAt;
    });
    while (this.relayDevices.size > MAX_RELAY_DEVICES && candidates.length > 0) {
      const victim = candidates.shift();
      if (!victim) break;
      this.relayDevices.delete(victim.id);
    }
  }

  computeRelayClientIdentity(req: IncomingMessage): RelayClientIdentity {
    const userAgent = readSingleHeader(req, "user-agent").slice(0, 180);
    const clientIp = extractRelayClientIp(req);
    const explicitId = sanitizeRelayDeviceId(readSingleHeader(req, "x-agy-device-id"));
    const explicitName = sanitizeRelayDeviceName(readSingleHeader(req, "x-agy-device-name"));
    const derivedLabel = deriveRelayDeviceLabel(userAgent);

    const id = explicitId
      ? `relay:${explicitId}`
      : `relay:ua_${crypto
          .createHash("sha256")
          .update(`${derivedLabel}|${userAgent.slice(0, 80)}|${clientIp}`, "utf8")
          .digest("hex")
          .slice(0, 12)}`;
    const label = explicitName || derivedLabel;
    return { id, label, explicitName, derivedLabel, userAgent, clientIp };
  }

  resolveRelayClientDevice(req: IncomingMessage): StoredDevice | null {
    const now = Date.now();
    const { id, label, explicitName, derivedLabel, userAgent, clientIp } =
      this.computeRelayClientIdentity(req);

    if (this.revokedAllRelayBefore > 0 || this.revokedRelayDeviceIds.has(id)) {
      return null;
    }

    const existing = this.relayDevices.get(id);
    if (existing) {
      existing.lastSeenAt = now;
      if (explicitName) {
        existing.label = explicitName;
      } else if (existing.label === "Relay Client" && derivedLabel !== "Relay Client") {
        existing.label = derivedLabel;
      }
      if (userAgent) existing.userAgent = userAgent;
      if (clientIp) existing.lastIp = clientIp;
      return existing;
    }

    const created: StoredDevice = {
      id,
      label,
      userAgent: userAgent || "AGY Cloud Relay",
      pairedAt: now,
      lastSeenAt: now,
      ...(clientIp ? { lastIp: clientIp } : {}),
      tokenHash: this.relayBridgeDevice.tokenHash,
    };
    this.relayDevices.set(id, created);
    this.pruneRelayDevices(now);
    return created;
  }

  buildPairedDevicesSnapshot(): LanPairedDevice[] {
    this.pruneRelayDevices();
    const connCounts = this.sseManager.countByDevice();

    const lanDevices: LanPairedDevice[] = Array.from(this.devices.values()).map(
      ({ tokenHash: _omit, ...rest }) => {
        const connectedCount = connCounts.get(rest.id) ?? 0;
        return {
          ...rest,
          channel: "lan",
          connectedCount,
          online: connectedCount > 0,
        };
      },
    );

    const relayPairedDevices: LanPairedDevice[] = Array.from(this.relayDevices.values()).map(
      ({ tokenHash: _omit, ...rest }) => {
        const connectedCount = connCounts.get(rest.id) ?? 0;
        return {
          ...rest,
          channel: "relay",
          connectedCount,
          online: connectedCount > 0,
        };
      },
    );

    return [...lanDevices, ...relayPairedDevices].sort((a, b) => {
      const aOnline = a.online ? 1 : 0;
      const bOnline = b.online ? 1 : 0;
      if (aOnline !== bOnline) return bOnline - aOnline;
      const aLast = a.lastSeenAt || a.pairedAt;
      const bLast = b.lastSeenAt || b.pairedAt;
      if (aLast !== bLast) return bLast - aLast;
      return b.pairedAt - a.pairedAt;
    });
  }

  revokeDevice(deviceId: string, clearWriteRate: (id: string) => void): void {
    const existedLan = this.devices.delete(deviceId);
    const existedRelay = this.relayDevices.delete(deviceId);
    const isRelayId =
      existedRelay || deviceId.startsWith("relay:") || deviceId === this.relayBridgeDevice.id;
    if (isRelayId) {
      this.revokedRelayDeviceIds.add(deviceId);
    }
    clearWriteRate(deviceId);
    this.sseManager.disconnectDevice(deviceId);
    if (existedLan) {
      this.persistDevices();
      this.delegate.onAudit?.(
        "lan.revoke_device",
        `Revoked LAN paired device ${deviceId}`,
        { deviceId },
        "warn",
      );
    } else if (isRelayId) {
      this.delegate.onAudit?.(
        "lan.disconnect_relay_device",
        `Revoked cloud relay client ${deviceId}`,
        { deviceId },
        "warn",
      );
    }
  }

  revokeAll(clearAllWriteRates: () => void): void {
    const lanCount = this.devices.size;
    const relayCount = this.relayDevices.size;
    const count = lanCount + relayCount;
    for (const relayId of this.relayDevices.keys()) {
      this.revokedRelayDeviceIds.add(relayId);
    }
    this.revokedAllRelayBefore = Date.now();
    this.devices.clear();
    this.relayDevices.clear();
    clearAllWriteRates();
    if (lanCount > 0) {
      this.persistDevices();
    }
    this.sseManager.clearAll();
    if (count > 0) {
      this.delegate.onAudit?.(
        "lan.revoke_all",
        `Revoked all ${count} remote devices (${lanCount} LAN, ${relayCount} relay)`,
        { count, lanCount, relayCount },
        "warn",
      );
    }
  }

  restoreRelayDevice(deviceId?: string): void {
    if (deviceId) {
      this.revokedRelayDeviceIds.delete(deviceId);
      if (this.revokedAllRelayBefore > 0 && this.revokedRelayDeviceIds.size === 0) {
        this.revokedAllRelayBefore = 0;
      }
    } else {
      this.revokedRelayDeviceIds.clear();
      this.revokedAllRelayBefore = 0;
    }
    this.delegate.onAudit?.(
      "lan.restore_relay_device",
      deviceId
        ? `Restored cloud relay access for ${deviceId}`
        : "Restored cloud relay access for all devices",
      { deviceId: deviceId ?? "*" },
      "info",
    );
  }

  getPushConfig(): RemotePushConfig {
    return { ...this.pushConfig };
  }

  /**
   * Returns a redacted push config safe for remote/mobile HTTP clients without exposing webhookSecret.
   */
  getPublicPushConfig(): RemotePushConfig & {
    hasWebhookSecret: boolean;
    hasNtfyToken: boolean;
  } {
    return {
      ...this.pushConfig,
      webhookSecret: "",
      ntfyToken: "",
      hasWebhookSecret: Boolean(this.pushConfig.webhookSecret?.trim()),
      hasNtfyToken: Boolean(this.pushConfig.ntfyToken?.trim()),
    };
  }

  setPushConfig(patch: Partial<RemotePushConfig>, options?: { audit?: boolean }): RemotePushConfig {
    const nextUrlRaw =
      typeof patch.barkUrl === "string" ? patch.barkUrl.trim() : this.pushConfig.barkUrl;
    let normalizedUrl = nextUrlRaw;
    if (nextUrlRaw) {
      normalizedUrl = normalizeBarkEndpoint(nextUrlRaw);
    }
    const nextNtfyRaw =
      typeof patch.ntfyUrl === "string"
        ? patch.ntfyUrl.trim()
        : (this.pushConfig.ntfyUrl ?? "").trim();
    let normalizedNtfyUrl = nextNtfyRaw;
    if (nextNtfyRaw) {
      normalizedNtfyUrl = normalizeNtfyEndpoint(nextNtfyRaw);
    }
    this.pushConfig = {
      barkEnabled:
        patch.barkEnabled !== undefined ? Boolean(patch.barkEnabled) : this.pushConfig.barkEnabled,
      barkUrl: normalizedUrl,
      webhookEnabled:
        patch.webhookEnabled !== undefined
          ? Boolean(patch.webhookEnabled)
          : Boolean(this.pushConfig.webhookEnabled),
      webhookUrl:
        typeof patch.webhookUrl === "string"
          ? patch.webhookUrl.trim()
          : (this.pushConfig.webhookUrl ?? ""),
      webhookType:
        patch.webhookType === "dingtalk" ||
        patch.webhookType === "wecom" ||
        patch.webhookType === "generic"
          ? patch.webhookType
          : (this.pushConfig.webhookType ?? "generic"),
      webhookSecret:
        typeof patch.webhookSecret === "string"
          ? patch.webhookSecret.trim()
          : (this.pushConfig.webhookSecret ?? ""),
      ntfyEnabled:
        patch.ntfyEnabled !== undefined
          ? Boolean(patch.ntfyEnabled)
          : Boolean(this.pushConfig.ntfyEnabled),
      ntfyUrl: normalizedNtfyUrl,
      ntfyToken:
        typeof patch.ntfyToken === "string"
          ? patch.ntfyToken.trim()
          : (this.pushConfig.ntfyToken ?? ""),
      privacySilentMode:
        patch.privacySilentMode !== undefined
          ? Boolean(patch.privacySilentMode)
          : Boolean(this.pushConfig.privacySilentMode),
      onApproval:
        patch.onApproval !== undefined ? Boolean(patch.onApproval) : this.pushConfig.onApproval,
      onComplete:
        patch.onComplete !== undefined ? Boolean(patch.onComplete) : this.pushConfig.onComplete,
      onError: patch.onError !== undefined ? Boolean(patch.onError) : this.pushConfig.onError,
      onlyWhenOffline:
        patch.onlyWhenOffline !== undefined
          ? Boolean(patch.onlyWhenOffline)
          : this.pushConfig.onlyWhenOffline,
    };
    if (options?.audit !== false) {
      this.delegate.onAudit?.(
        "lan.update_push_settings",
        `Updated remote push barkEnabled=${this.pushConfig.barkEnabled} webhookEnabled=${Boolean(this.pushConfig.webhookEnabled)} ntfyEnabled=${Boolean(this.pushConfig.ntfyEnabled)} privacySilentMode=${Boolean(this.pushConfig.privacySilentMode)}`,
        {
          barkEnabled: this.pushConfig.barkEnabled,
          webhookEnabled: Boolean(this.pushConfig.webhookEnabled),
          webhookType: this.pushConfig.webhookType ?? "generic",
          ntfyEnabled: Boolean(this.pushConfig.ntfyEnabled),
          privacySilentMode: Boolean(this.pushConfig.privacySilentMode),
          onlyWhenOffline: this.pushConfig.onlyWhenOffline,
        },
        "info",
      );
    }
    return this.getPushConfig();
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
    const normalized = typeof override === "string" ? { barkUrl: override } : (override ?? {});
    if (typeof normalized.ntfyUrl === "string" && normalized.ntfyUrl.trim()) {
      const res = await this.pushService.sendNtfyTest({
        url: normalized.ntfyUrl.trim(),
        token:
          normalized.ntfyToken !== undefined ? normalized.ntfyToken : this.pushConfig.ntfyToken,
        privacySilentMode:
          normalized.privacySilentMode !== undefined
            ? normalized.privacySilentMode
            : Boolean(this.pushConfig.privacySilentMode),
      });
      if (!res.ok) {
        this.delegate.onAudit?.(
          "lan.push_test_failed",
          `ntfy push test failed: ${res.error ?? "unknown error"}`,
          { channel: "ntfy" },
          "warn",
        );
      }
      return res;
    }
    if (typeof normalized.webhookUrl === "string" && normalized.webhookUrl.trim()) {
      const res = await this.pushService.sendWebhookTest({
        url: normalized.webhookUrl.trim(),
        type: normalized.webhookType ?? this.pushConfig.webhookType ?? "generic",
        secret:
          normalized.webhookSecret !== undefined
            ? normalized.webhookSecret
            : this.pushConfig.webhookSecret,
      });
      if (!res.ok) {
        this.delegate.onAudit?.(
          "lan.push_test_failed",
          `Webhook push test failed: ${res.error ?? "unknown error"}`,
          { channel: normalized.webhookType ?? "generic" },
          "warn",
        );
      }
      return res;
    }

    const targetUrl =
      typeof normalized.barkUrl === "string" && normalized.barkUrl.trim()
        ? normalized.barkUrl.trim()
        : this.pushConfig.barkUrl;
    if (!targetUrl.trim() && (this.pushConfig.ntfyUrl ?? "").trim()) {
      return this.pushService.sendNtfyTest({
        url: (this.pushConfig.ntfyUrl ?? "").trim(),
        token: this.pushConfig.ntfyToken,
        privacySilentMode: Boolean(this.pushConfig.privacySilentMode),
      });
    }
    const res = await this.pushService.sendTest(targetUrl);
    if (!res.ok) {
      this.delegate.onAudit?.(
        "lan.push_test_failed",
        `Bark test push failed: ${res.error ?? "unknown"}`,
        { error: res.error },
        "warn",
      );
    }
    return res;
  }

  private hasAnyEnabledPushChannel(cfg: RemotePushConfig): boolean {
    return Boolean(
      (cfg.barkEnabled && cfg.barkUrl.trim()) ||
        (cfg.webhookEnabled && (cfg.webhookUrl ?? "").trim()) ||
        (cfg.ntfyEnabled && (cfg.ntfyUrl ?? "").trim()),
    );
  }

  async dispatchPushForEvent(event: AcpNormalizedEvent): Promise<void> {
    const cfg = this.pushConfig;
    if (!this.hasAnyEnabledPushChannel(cfg)) return;
    const hasOnlineClients = this.sseManager.hasOnlineClients();
    const sid =
      "sessionId" in event && typeof event.sessionId === "string" ? event.sessionId : null;

    let res: { ok: boolean; skipped?: boolean; error?: string } | null = null;
    if (event.type === "permission_request") {
      if (!cfg.onApproval) return;
      const req = event.request;
      res = await this.pushService.sendNotification(cfg, {
        dedupKey: `perm:${req.requestId}`,
        title: "需要权限审批",
        body: `${req.toolTitle}${req.reason ? ` · ${req.reason}` : ""}`,
        sessionId: req.sessionId,
        tab: "approvals",
        level: "timeSensitive",
        hasOnlineClients,
      });
    } else if (event.type === "ask_question") {
      if (!cfg.onApproval) return;
      const req = event.request;
      res = await this.pushService.sendNotification(cfg, {
        dedupKey: `ask:${req.requestId}`,
        title: req.title || "Agent 等待你的回复",
        body: req.prompt,
        sessionId: req.sessionId,
        tab: "approvals",
        level: "timeSensitive",
        hasOnlineClients,
      });
    } else if (event.type === "plan_updated") {
      if (!cfg.onApproval || !this.delegate.getAllPendingApprovals) return;
      const snap = await this.delegate.getAllPendingApprovals().catch(() => null);
      const pendingPlans = (snap?.plans ?? []).filter(
        (pl) => pl.status === "pending" && (!sid || pl.sessionId === sid),
      );
      for (const pl of pendingPlans) {
        const planRes = await this.pushService.sendNotification(cfg, {
          dedupKey: `plan:${pl.id}`,
          title: "新的执行计划待审批",
          body: pl.title || "请查看并确认执行计划",
          sessionId: pl.sessionId,
          tab: "approvals",
          level: "timeSensitive",
          hasOnlineClients,
        });
        if (!planRes.ok && !planRes.skipped && planRes.error) {
          this.delegate.onAudit?.(
            "lan.push_failed",
            `Bark push failed: ${planRes.error}`,
            { eventType: event.type, error: planRes.error },
            "warn",
          );
        }
      }
      return;
    } else if (event.type === "turn_completed") {
      if (event.status === "error") {
        if (!cfg.onError) return;
        res = await this.pushService.sendNotification(cfg, {
          dedupKey: `turn_err:${event.turnId || sid || Date.now()}`,
          title: "任务执行出错",
          body: event.error || "请查看会话异常详情",
          sessionId: sid,
          tab: "chat",
          level: "timeSensitive",
          hasOnlineClients,
        });
      } else if (event.status === "completed") {
        if (!cfg.onComplete) return;
        res = await this.pushService.sendNotification(cfg, {
          dedupKey: `turn_done:${event.turnId || sid || Date.now()}`,
          title: "任务已完成",
          body: "桌面端已完成本轮回复",
          sessionId: sid,
          tab: "chat",
          level: "active",
          hasOnlineClients,
        });
      }
    } else if (event.type === "error") {
      if (!cfg.onError) return;
      res = await this.pushService.sendNotification(cfg, {
        dedupKey: `err:${sid ?? "global"}:${event.message.slice(0, 64)}`,
        title: "任务执行异常",
        body: event.message || "运行过程中遇到异常",
        sessionId: sid,
        tab: "chat",
        level: "timeSensitive",
        hasOnlineClients,
      });
    }

    if (res && !res.ok && !res.skipped && res.error) {
      this.delegate.onAudit?.(
        "lan.push_failed",
        `Bark push failed: ${res.error}`,
        { eventType: event.type, error: res.error },
        "warn",
      );
    }
  }

  async dispatchPushForComputerGrant(ev: ComputerGrantNeededEvent): Promise<void> {
    const cfg = this.pushConfig;
    if (!this.hasAnyEnabledPushChannel(cfg) || !cfg.onApproval) return;
    const res = await this.pushService.sendNotification(cfg, {
      dedupKey: `computer_grant:${ev.sessionId ?? "global"}:${ev.timestamp}`,
      title: "需要桌面操控授权",
      body: ev.reason || "Agent 请求授权电脑操控",
      sessionId: ev.sessionId ?? null,
      tab: "chat",
      level: "timeSensitive",
      hasOnlineClients: this.sseManager.hasOnlineClients(),
    });
    if (!res.ok && !res.skipped && res.error) {
      this.delegate.onAudit?.(
        "lan.push_failed",
        `Bark push failed: ${res.error}`,
        { eventType: "computer_grant_needed", error: res.error },
        "warn",
      );
    }
  }
}
