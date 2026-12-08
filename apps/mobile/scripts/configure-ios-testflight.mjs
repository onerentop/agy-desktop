import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function printUsage() {
  console.log(
    `
Usage:
  node apps/mobile/scripts/configure-ios-testflight.mjs [options]

Recommended (Automatic Cloud Signing - no Mac / no .p12 needed):
  --team-id <TEAM_ID>                 10-char Apple Developer Team ID
  --issuer-id <ISSUER_ID>             App Store Connect API Issuer ID (UUID)
  --p8 <path/to/AuthKey_XXXX.p8>      App Store Connect API .p8 private key
  [--key-id <KEY_ID>]                 Optional if filename matches AuthKey_<KEY_ID>.p8
  [--bundle-id <BUNDLE_ID>]           Optional custom Bundle ID (default: com.agydesktop.mobile)

Optional Manual Signing (.p12 + .mobileprovision):
  --p12 <path/to/dist.p12>            Apple Distribution certificate (.p12)
  --p12-password <PASSWORD>           Password used when exporting .p12
  --profile <path/to/app.mobileprovision>  App Store Provisioning Profile

Flags:
  --repo <owner/repo>                 Optional GitHub repo override (defaults to current git remote)
  --dry-run                           Validate files & list secrets to set without calling gh
  --help                              Show this help
`.trim(),
  );
}

function inferKeyIdFromFilename(p8Path) {
  const base = path.basename(p8Path);
  const match = base.match(/^AuthKey_([A-Z0-9]{8,12})\.p8$/i);
  return match ? match[1].toUpperCase() : "";
}

function readFileBase64(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }
  return fs.readFileSync(resolved).toString("base64");
}

function setGitHubSecret(name, value, repo) {
  const ghArgs = ["secret", "set", name];
  if (repo) {
    ghArgs.push("--repo", repo);
  }
  const result = spawnSync("gh", ghArgs, {
    input: value,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.error) {
    throw new Error(`Failed to execute gh CLI: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`gh secret set ${name} failed: ${(result.stderr || result.stdout).trim()}`);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || Object.keys(args).length === 0) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  const secrets = new Map();

  if (args.p8) {
    const p8Resolved = path.resolve(String(args.p8));
    if (!fs.existsSync(p8Resolved)) {
      throw new Error(`API key .p8 file not found: ${p8Resolved}`);
    }
    const p8Text = fs.readFileSync(p8Resolved, "utf8");
    if (!p8Text.includes("BEGIN PRIVATE KEY")) {
      throw new Error(`Invalid .p8 file (missing BEGIN PRIVATE KEY header): ${p8Resolved}`);
    }
    const keyId = String(args["key-id"] || inferKeyIdFromFilename(p8Resolved) || "").trim();
    if (!keyId) {
      throw new Error("Could not infer API Key ID from filename; please pass --key-id <KEY_ID>.");
    }
    if (!args["issuer-id"]) {
      throw new Error("Missing --issuer-id for App Store Connect API Key.");
    }
    secrets.set("APP_STORE_CONNECT_API_KEY_ID", keyId);
    secrets.set("APP_STORE_CONNECT_API_ISSUER_ID", String(args["issuer-id"]).trim());
    secrets.set("APP_STORE_CONNECT_API_KEY_BASE64", Buffer.from(p8Text, "utf8").toString("base64"));
  }

  if (args["team-id"]) {
    const teamId = String(args["team-id"]).trim();
    if (!/^[A-Z0-9]{10}$/i.test(teamId)) {
      throw new Error(`APPLE_TEAM_ID should be a 10-character alphanumeric ID, got: ${teamId}`);
    }
    secrets.set("APPLE_TEAM_ID", teamId.toUpperCase());
  }

  if (args["bundle-id"]) {
    secrets.set("IOS_BUNDLE_ID", String(args["bundle-id"]).trim());
  }

  if (args.p12 || args.profile) {
    if (!args.p12 || !args.profile) {
      throw new Error("Manual signing requires both --p12 and --profile.");
    }
    secrets.set("IOS_BUILD_CERTIFICATE_BASE64", readFileBase64(String(args.p12)));
    secrets.set("IOS_PROVISION_PROFILE_BASE64", readFileBase64(String(args.profile)));
    if (args["p12-password"] !== undefined) {
      secrets.set("IOS_P12_PASSWORD", String(args["p12-password"]));
    }
  }

  if (secrets.size === 0) {
    throw new Error("No valid secrets specified. Pass --help to see usage.");
  }

  const repo = typeof args.repo === "string" ? args.repo : "";
  console.log(`Prepared ${secrets.size} GitHub repository secret(s):`);
  for (const name of secrets.keys()) {
    console.log(`  - ${name}`);
  }

  if (args["dry-run"]) {
    console.log("Dry run complete (no secrets uploaded).");
    return;
  }

  for (const [name, value] of secrets.entries()) {
    setGitHubSecret(name, value, repo);
    console.log(`✓ Uploaded secret: ${name}`);
  }
  console.log("\nAll iOS TestFlight secrets configured. Trigger a signed TestFlight build with:");
  console.log(
    "  gh workflow run build-mobile.yml --ref master -f platform=ios -f ios_signing=signed -f upload_testflight=true",
  );
}

try {
  main();
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
