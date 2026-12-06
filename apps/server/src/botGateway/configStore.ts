import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { BotGatewayConfig } from "@agy-desktop/shared";
import type { SecretStore } from "../secrets.ts";

const BOT_SECRET_TELEGRAM_TOKEN = "bot-gateway-telegram-token";
const BOT_SECRET_FEISHU_APP_SECRET = "bot-gateway-feishu-app-secret";
const BOT_SECRET_FEISHU_VERIFICATION_TOKEN = "bot-gateway-feishu-verification-token";
const BOT_SECRET_FEISHU_WEBHOOK_URL = "bot-gateway-feishu-webhook-url";

export const DEFAULT_BOT_GATEWAY_CONFIG: BotGatewayConfig = {
  telegram: {
    enabled: false,
    botToken: "",
    allowedChatIds: [],
    defaultProjectId: null,
    defaultBotId: null,
    pollIntervalSec: 5,
  },
  feishu: {
    enabled: false,
    appId: "",
    appSecret: "",
    verificationToken: "",
    webhookUrl: "",
    allowedChatIds: [],
    defaultProjectId: null,
    defaultBotId: null,
  },
};

export function loadBotGatewayConfig(
  configPath: string,
  secrets?: SecretStore,
): { config: BotGatewayConfig; migratedPlaintextSecrets: boolean } {
  let config: BotGatewayConfig = structuredClone(DEFAULT_BOT_GATEWAY_CONFIG);
  let migratedPlaintextSecrets = false;
  try {
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<BotGatewayConfig>;
      config = {
        telegram: { ...DEFAULT_BOT_GATEWAY_CONFIG.telegram, ...(parsed.telegram ?? {}) },
        feishu: { ...DEFAULT_BOT_GATEWAY_CONFIG.feishu, ...(parsed.feishu ?? {}) },
      };
    }
  } catch {
    config = structuredClone(DEFAULT_BOT_GATEWAY_CONFIG);
  }

  if (secrets) {
    const resolveField = (secretKey: string, diskValue: string): string => {
      const stored = secrets.get(secretKey);
      if (stored !== null && stored !== undefined && stored.length > 0) {
        if (diskValue.trim().length > 0) {
          migratedPlaintextSecrets = true;
        }
        return stored;
      }
      if (diskValue.trim().length > 0) {
        try {
          secrets.set(secretKey, diskValue.trim());
          migratedPlaintextSecrets = true;
        } catch {
          // Keep in-memory value even if secret migration fails
        }
        return diskValue.trim();
      }
      return "";
    };

    config.telegram.botToken = resolveField(BOT_SECRET_TELEGRAM_TOKEN, config.telegram.botToken);
    config.feishu.appSecret = resolveField(BOT_SECRET_FEISHU_APP_SECRET, config.feishu.appSecret);
    config.feishu.verificationToken = resolveField(
      BOT_SECRET_FEISHU_VERIFICATION_TOKEN,
      config.feishu.verificationToken,
    );
    config.feishu.webhookUrl = resolveField(
      BOT_SECRET_FEISHU_WEBHOOK_URL,
      config.feishu.webhookUrl,
    );
  }

  return { config, migratedPlaintextSecrets };
}

export function saveBotGatewayConfig(
  configPath: string,
  config: BotGatewayConfig,
  secrets?: SecretStore,
): void {
  try {
    const diskConfig: BotGatewayConfig = structuredClone(config);
    if (secrets) {
      const persistSecret = (secretKey: string, value: string): boolean => {
        try {
          const trimmed = value.trim();
          if (trimmed) {
            secrets.set(secretKey, trimmed);
          } else {
            secrets.delete(secretKey);
          }
          return true;
        } catch {
          return false;
        }
      };
      if (persistSecret(BOT_SECRET_TELEGRAM_TOKEN, config.telegram.botToken)) {
        diskConfig.telegram.botToken = "";
      }
      if (persistSecret(BOT_SECRET_FEISHU_APP_SECRET, config.feishu.appSecret)) {
        diskConfig.feishu.appSecret = "";
      }
      if (persistSecret(BOT_SECRET_FEISHU_VERIFICATION_TOKEN, config.feishu.verificationToken)) {
        diskConfig.feishu.verificationToken = "";
      }
      if (persistSecret(BOT_SECRET_FEISHU_WEBHOOK_URL, config.feishu.webhookUrl)) {
        diskConfig.feishu.webhookUrl = "";
      }
    }

    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const tmpPath = `${configPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    const payload = JSON.stringify(diskConfig, null, 2);
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    try {
      fs.renameSync(tmpPath, configPath);
    } catch {
      fs.writeFileSync(configPath, payload, { encoding: "utf8", mode: 0o600 });
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
    }
    try {
      fs.chmodSync(configPath, 0o600);
    } catch {
      // ignore
    }
  } catch {
    // Ignore transient disk write failures
  }
}
