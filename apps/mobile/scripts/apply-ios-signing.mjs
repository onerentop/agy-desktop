import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_RELEASE_CONFIG_ID = "504EC3181FED79650016851F";
const PROJECT_RELEASE_CONFIG_ID = "504EC3151FED79650016851F";

function quotePbxValue(value) {
  if (/^[A-Za-z0-9_./-]+$/.test(value)) {
    return value;
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function upsertBuildSetting(block, key, value) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keyToken = /^[A-Za-z0-9_]+$/.test(key) ? key : `"${key}"`;
  const linePattern = new RegExp(`^([ \\t]*)(?:"?${escapedKey}"?)\\s*=\\s*[^;]*;\\r?$`, "m");

  if (value === null || value === undefined || value === "") {
    return block.replace(
      new RegExp(`^[ \\t]*(?:"?${escapedKey}"?)\\s*=\\s*[^;]*;\\r?\\n?`, "gm"),
      "",
    );
  }

  const formatted = `${keyToken} = ${quotePbxValue(String(value))};`;
  if (linePattern.test(block)) {
    return block.replace(linePattern, `$1${formatted}`);
  }

  return block.replace(/(buildSettings\s*=\s*\{\r?\n)/, `$1\t\t\t\t${formatted}\n`);
}

function patchConfigBlock(pbxproj, configId, mutator) {
  const blockPattern = new RegExp(
    `(${configId}\\s*\\/\\*[^*]*\\*\\/\\s*=\\s*\\{[\\s\\S]*?buildSettings\\s*=\\s*\\{[\\s\\S]*?\\n\\t\\t\\t\\};)`,
  );
  const match = pbxproj.match(blockPattern);
  if (!match) {
    throw new Error(`Could not locate XCBuildConfiguration block ${configId} in project.pbxproj`);
  }
  const updated = mutator(match[1]);
  return pbxproj.replace(blockPattern, updated);
}

/**
 * Patch only the App target's Release buildSettings (and project-level legacy CODE_SIGN_IDENTITY)
 * so CocoaPods dynamic frameworks are never polluted by global xcodebuild CLI overrides.
 */
export function patchPbxprojForRelease(pbxproj, options) {
  const {
    mode = "unsigned",
    version,
    buildNumber,
    bundleId,
    teamId = "",
    signIdentity = "",
    profileName = "",
  } = options;

  let next = patchConfigBlock(pbxproj, APP_RELEASE_CONFIG_ID, (block) => {
    let b = block;
    if (version) {
      b = upsertBuildSetting(b, "MARKETING_VERSION", version);
    }
    if (buildNumber) {
      b = upsertBuildSetting(b, "CURRENT_PROJECT_VERSION", buildNumber);
    }
    if (bundleId) {
      b = upsertBuildSetting(b, "PRODUCT_BUNDLE_IDENTIFIER", bundleId);
    }

    if (mode === "manual") {
      if (!teamId || !signIdentity || !profileName) {
        throw new Error("Manual signing mode requires teamId, signIdentity, and profileName");
      }
      b = upsertBuildSetting(b, "CODE_SIGN_STYLE", "Manual");
      b = upsertBuildSetting(b, "DEVELOPMENT_TEAM", teamId);
      b = upsertBuildSetting(b, "CODE_SIGN_IDENTITY", signIdentity);
      b = upsertBuildSetting(b, "CODE_SIGN_IDENTITY[sdk=iphoneos*]", signIdentity);
      b = upsertBuildSetting(b, "PROVISIONING_PROFILE_SPECIFIER", profileName);
    } else if (mode === "automatic") {
      if (!teamId) {
        throw new Error("Automatic cloud signing mode requires teamId");
      }
      b = upsertBuildSetting(b, "CODE_SIGN_STYLE", "Automatic");
      b = upsertBuildSetting(b, "DEVELOPMENT_TEAM", teamId);
      b = upsertBuildSetting(b, "CODE_SIGN_IDENTITY", "Apple Distribution");
      b = upsertBuildSetting(b, "CODE_SIGN_IDENTITY[sdk=iphoneos*]", "Apple Distribution");
      b = upsertBuildSetting(b, "PROVISIONING_PROFILE_SPECIFIER", null);
    } else if (mode !== "unsigned") {
      throw new Error(`Unsupported signing mode: ${mode}`);
    }

    return b;
  });

  if (mode === "manual" || mode === "automatic") {
    const projectIdentity = mode === "manual" ? signIdentity : "Apple Distribution";
    next = patchConfigBlock(next, PROJECT_RELEASE_CONFIG_ID, (block) =>
      upsertBuildSetting(block, "CODE_SIGN_IDENTITY", projectIdentity),
    );
  }

  return next;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const val = argv[i + 1];
    if (val === undefined || val.startsWith("--")) {
      args[key] = "true";
    } else {
      args[key] = val;
      i += 1;
    }
  }
  return args;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const defaultPbxPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../ios/App/App.xcodeproj/project.pbxproj",
  );
  const pbxPath = path.resolve(args.pbxproj || defaultPbxPath);
  const raw = fs.readFileSync(pbxPath, "utf8");
  const patched = patchPbxprojForRelease(raw, {
    mode: args.mode || "unsigned",
    version: args.version,
    buildNumber: args["build-number"],
    bundleId: args["bundle-id"],
    teamId: args["team-id"],
    signIdentity: args["sign-identity"],
    profileName: args["profile-name"],
  });
  fs.writeFileSync(pbxPath, patched, "utf8");
  console.log(
    `Patched ${path.relative(process.cwd(), pbxPath)} (mode=${args.mode || "unsigned"}, bundleId=${args["bundle-id"] || "unchanged"}, version=${args.version || "unchanged"}, build=${args["build-number"] || "unchanged"})`,
  );
}
