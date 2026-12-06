import crypto from "node:crypto";
import {
  type CustomSecretMeta,
  DEFAULT_SECURITY_PRIVACY_CONFIG,
  type PostSwarmMessageInput,
  type SecurityPrivacyConfig,
} from "@agy-desktop/shared";
import type { ModelPricingSyncService } from "../agent/modelPricingSync.ts";
import type { SwarmBoardService } from "../fleet/swarmBoardService.ts";
import {
  buildSecretPreview,
  CUSTOM_SECRET_KEY_PREFIX,
  type CustomSecretEntry,
  sharedOutboundSecretGuard,
} from "../security/outboundSecretGuard.ts";
import { sharedTurnTaintTracker } from "../security/taintGuard.ts";
import type { IpcHandlerContext } from "./context.ts";

export function registerSecurityAndPricingHandlers(
  ctx: Pick<IpcHandlerContext, "handleTrusted" | "agent" | "secrets" | "recordAudit">,
  deps: {
    swarmBoard: SwarmBoardService;
    pricingSync: ModelPricingSyncService;
  },
): void {
  const { handleTrusted, agent, secrets, recordAudit } = ctx;
  const { swarmBoard, pricingSync } = deps;

  handleTrusted(
    "security:testOutboundRedaction",
    async (_ev, input: { text: string; configOverride?: Partial<SecurityPrivacyConfig> }) => {
      const cfg = await agent.getConfig();
      const basePrivacy = cfg.securityPrivacy ?? DEFAULT_SECURITY_PRIVACY_CONFIG;
      const mergedPrivacy: SecurityPrivacyConfig = {
        ...basePrivacy,
        ...(input?.configOverride ?? {}),
      };
      const customSecrets: CustomSecretEntry[] = [];
      if (secrets) {
        for (const meta of mergedPrivacy.outboundCustomSecrets ?? []) {
          const val = secrets.get(`${CUSTOM_SECRET_KEY_PREFIX}${meta.id}`);
          if (val && val.length >= 8) {
            customSecrets.push({ id: meta.id, label: meta.label, value: val });
          }
        }
      }
      return sharedOutboundSecretGuard.processOutboundText(
        typeof input?.text === "string" ? input.text : "",
        {
          config: mergedPrivacy,
          customSecrets,
        },
      );
    },
  );

  handleTrusted(
    "security:addCustomSecret",
    async (_ev, input: { label: string; value: string }): Promise<CustomSecretMeta> => {
      const label = (input?.label ?? "").trim().slice(0, 80);
      const value = (input?.value ?? "").trim();
      if (!label) {
        throw new Error("请填写密钥名称");
      }
      if (value.length < 8) {
        throw new Error("自定义密钥长度至少需要 8 个字符");
      }
      if (!secrets) {
        throw new Error("系统密钥存储暂不可用");
      }
      const id = crypto.randomUUID();
      secrets.set(`${CUSTOM_SECRET_KEY_PREFIX}${id}`, value);
      const meta: CustomSecretMeta = {
        id,
        label,
        preview: buildSecretPreview(value),
        length: value.length,
        createdAt: Date.now(),
      };
      const cfg = await agent.getConfig();
      const cur = cfg.securityPrivacy ?? DEFAULT_SECURITY_PRIVACY_CONFIG;
      const nextList = [...(cur.outboundCustomSecrets ?? []), meta].slice(-100);
      await agent.updateConfig({
        securityPrivacy: {
          ...cur,
          outboundCustomSecrets: nextList,
        },
      });
      recordAudit(
        "security",
        "security.addCustomSecret",
        `Registered custom outbound redaction secret "${label}" (len=${value.length})`,
        { id, label, length: value.length },
      );
      return meta;
    },
  );

  handleTrusted("security:removeCustomSecret", async (_ev, id: string) => {
    const cleanId = (id ?? "").trim();
    if (!cleanId) return { ok: false };
    secrets?.delete(`${CUSTOM_SECRET_KEY_PREFIX}${cleanId}`);
    const cfg = await agent.getConfig();
    const cur = cfg.securityPrivacy ?? DEFAULT_SECURITY_PRIVACY_CONFIG;
    const nextList = (cur.outboundCustomSecrets ?? []).filter((item) => item.id !== cleanId);
    await agent.updateConfig({
      securityPrivacy: {
        ...cur,
        outboundCustomSecrets: nextList,
      },
    });
    recordAudit(
      "security",
      "security.removeCustomSecret",
      `Removed custom outbound redaction secret ${cleanId}`,
      { id: cleanId },
    );
    return { ok: true };
  });

  handleTrusted("security:getTurnTaintState", (_ev, sessionId: string) => {
    return sharedTurnTaintTracker.getState(typeof sessionId === "string" ? sessionId : "");
  });

  handleTrusted("security:clearTurnTaintState", (_ev, sessionId: string) => {
    if (typeof sessionId === "string" && sessionId.trim()) {
      sharedTurnTaintTracker.clear(sessionId.trim());
    }
    return { ok: true };
  });

  handleTrusted("swarmBoard:list", (_ev, projectId?: string | null) => {
    return swarmBoard.list(projectId ?? null);
  });

  handleTrusted("swarmBoard:post", (_ev, input: PostSwarmMessageInput) => {
    const res = swarmBoard.post(input);
    if (res.ok && res.message) {
      recordAudit(
        "fleet",
        "swarmBoard.post",
        `Posted ${res.message.kind} from ${res.message.fromRole} to ${res.message.toTarget} (round ${res.message.round}/${res.message.maxRounds})`,
        { projectKey: res.message.projectKey, messageId: res.message.id },
      );
    }
    return res;
  });

  handleTrusted("swarmBoard:clear", (_ev, projectId?: string | null) => {
    const res = swarmBoard.clear(projectId ?? null);
    recordAudit("fleet", "swarmBoard.clear", `Cleared ${res.removedCount} swarm board message(s)`, {
      projectId: projectId ?? null,
    });
    return res;
  });

  handleTrusted("pricing:getStatus", () => {
    return pricingSync.getStatus();
  });

  handleTrusted("pricing:syncNow", async () => {
    const status = await pricingSync.syncNow();
    recordAudit(
      "system",
      "pricing.syncNow",
      `Synced models.dev pricing catalog (${status.modelCount} models, source=${status.source})`,
      { modelCount: status.modelCount, error: status.error },
      status.error ? "warn" : "info",
    );
    return status;
  });

  handleTrusted("pricing:getRates", (_ev, query?: string) => {
    return pricingSync.getRates(typeof query === "string" ? query : "");
  });
}
