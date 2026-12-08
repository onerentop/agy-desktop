import path from "node:path";
import { AgyRelayServer } from "./relayServer.ts";

const host = process.env.RELAY_HOST || "0.0.0.0";
const port = Number.parseInt(process.env.RELAY_PORT || "8787", 10) || 8787;
const publicBaseUrl = process.env.RELAY_PUBLIC_URL || "";
const dataFilePath = path.resolve(process.env.RELAY_DATA_FILE || "./data/relay-store.json");
const jwtSecret = process.env.RELAY_JWT_SECRET || undefined;
const allowRegistration =
  (process.env.RELAY_ALLOW_REGISTRATION || "false").toLowerCase() === "true";
const trustProxy = (process.env.RELAY_TRUST_PROXY || "false").toLowerCase() === "true";
const allowedHosts = (process.env.RELAY_ALLOWED_HOSTS || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

const adminUser = (process.env.RELAY_ADMIN_USER || "").trim();
const adminPass = process.env.RELAY_ADMIN_PASS || "";
const seedAdmin = adminUser && adminPass ? { username: adminUser, password: adminPass } : null;

const relay = new AgyRelayServer({
  host,
  port,
  publicBaseUrl,
  trustProxy,
  allowedHosts,
  dataFilePath,
  jwtSecret,
  allowRegistration,
  seedAdmin,
});

const info = await relay.start();
console.log(
  `[agy-relay] listening on http://${info.host}:${info.port} (users=${relay.authStore.getUserCount()}, registration=${allowRegistration ? "open" : "closed"})`,
);

const shutdown = async (signal: string) => {
  console.log(`[agy-relay] received ${signal}, shutting down...`);
  await relay.stop();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
