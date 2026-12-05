import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const showReport = process.argv.includes("--report");

const DEFAULT_MAX_LINES = 1200;

/**
 * Baseline ratchet for pre-existing large production source files.
 * Files listed here may shrink over time (and should be tightened or removed
 * once below DEFAULT_MAX_LINES), but must not grow past their ceiling.
 * Any unlisted production source file exceeding DEFAULT_MAX_LINES fails CI.
 */
const LEGACY_LINE_LIMITS = {
  "apps/server/src/agentBridge.ts": 4600,
  "apps/server/src/lanWebUiServer.ts": 2850,
  "apps/web/src/features/chat/ChatPane.tsx": 2650,
  "crates/host-core/src/computer_macos.rs": 2600,
  "crates/host-core/src/permissions.rs": 2450,
  "apps/web/src/features/settings/AuthModelsSection.tsx": 2400,
  "apps/server/src/computerUseService.ts": 2400,
  "apps/server/src/extensionsService.ts": 2300,
  "apps/web/src/features/composer/Composer.tsx": 2250,
  "packages/antigravity-acp/src/session.ts": 2050,
  "packages/antigravity-acp/src/providerQuotas.ts": 2050,
  "apps/web/src/lib/locales/en.ts": 2050,
  "apps/desktop/electron/main/previewView.ts": 2000,
  "apps/web/src/features/sidebar/Sidebar.tsx": 2000,
  "crates/host-core/src/computer_native.rs": 2000,
  "apps/web/src/lib/locales/zh-CN.ts": 2000,
  "apps/mobile/src/screens/ChatScreen.tsx": 1950,
  "apps/web/src/features/work-panel/ReviewTab.tsx": 1900,
  "apps/web/src/features/review-queue/ReviewQueuePage.tsx": 1850,
  "apps/mobile/src/components/WorkspaceToolsSheet.tsx": 1800,
  "crates/host-core/src/handlers/computer_execute.rs": 1800,
  "apps/desktop/electron/main/index.ts": 1750,
  "apps/web/src/features/extensions/ExtensionsCenter.tsx": 1750,
  "crates/host-core/src/review.rs": 1750,
  "apps/mobile/src/screens/HostsScreen.tsx": 1650,
  "apps/web/src/features/settings/SettingsDialog.tsx": 1650,
  "packages/shared/src/ipc.ts": 1650,
  "apps/server/src/sessionOrchestrationMcp.ts": 1650,
  "apps/server/src/botGatewayService.ts": 1600,
  "apps/web/src/features/settings/providers/ProviderInstanceDetail.tsx": 1600,
  "apps/web/src/features/work-panel/GitDeliveryPanel.tsx": 1550,
  "apps/web/src/features/scheduled/ScheduledPage.tsx": 1550,
  "apps/web/src/features/chat/SubagentChatCard.tsx": 1500,
  "packages/antigravity-acp/src/backends.ts": 1450,
  "apps/web/src/features/work-panel/WorkersTab.tsx": 1450,
  "apps/web/src/lib/contextUsageMetrics.ts": 1400,
  "apps/web/src/features/work-panel/SessionsHubPanel.tsx": 1400,
  "apps/web/src/features/work-panel/FilesTab.tsx": 1400,
  "apps/web/src/features/settings/LanWebUiSection.tsx": 1350,
};

/**
 * RPC methods explicitly exempted because they are one-way notifications
 * rather than request/response handlers dispatched in Rust host-core.
 */
const EXPLICIT_NOTIFICATION_METHODS = new Set([]);

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function relToRoot(absPath) {
  return toPosix(path.relative(rootDir, absPath));
}

function walkFiles(dir, { skipDirs = new Set(), fileFilter = () => true }, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      walkFiles(full, { skipDirs, fileFilter }, out);
    } else if (entry.isFile() && fileFilter(entry.name, full)) {
      out.push(full);
    }
  }
  return out;
}

// ============================================================================
// 1. Workspace Package Dependency DAG Check
// ============================================================================
function checkWorkspaceDag() {
  const failures = [];
  const meta = new Map();
  const graph = new Map();

  for (const layer of ["apps", "packages"]) {
    const layerDir = path.join(rootDir, layer);
    if (!fs.existsSync(layerDir)) continue;
    for (const entry of fs.readdirSync(layerDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgJsonPath = path.join(layerDir, entry.name, "package.json");
      if (!fs.existsSync(pkgJsonPath)) continue;
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
      if (!pkg.name) continue;
      meta.set(pkg.name, { layer, relPath: `${layer}/${entry.name}/package.json` });
      graph.set(pkg.name, new Set());
    }
  }

  let edgeCount = 0;
  for (const [pkgName, info] of meta.entries()) {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, info.relPath), "utf8"));
    const depSections = [
      pkg.dependencies,
      pkg.devDependencies,
      pkg.peerDependencies,
      pkg.optionalDependencies,
    ];
    for (const section of depSections) {
      if (!section || typeof section !== "object") continue;
      for (const [depName, versionRange] of Object.entries(section)) {
        if (typeof versionRange !== "string" || !versionRange.startsWith("workspace:")) {
          continue;
        }
        graph.get(pkgName).add(depName);
        edgeCount += 1;

        const targetInfo = meta.get(depName);
        if (!targetInfo) {
          failures.push(`Unknown workspace dependency: ${pkgName} (${info.relPath}) -> ${depName}`);
          continue;
        }
        if (info.layer === "packages" && targetInfo.layer === "apps") {
          failures.push(
            `Reverse layer dependency forbidden: ${pkgName} (${info.relPath}) -> ${depName} (${targetInfo.relPath})`,
          );
        }
        if (
          pkgName === "@agy-desktop/server" &&
          (depName === "@agy-desktop/desktop" || depName === "@agy-desktop/web")
        ) {
          failures.push(
            `Server decoupling violation: ${pkgName} (${info.relPath}) must not depend on ${depName} (${targetInfo.relPath})`,
          );
        }
      }
    }
  }

  // Three-color DFS cycle detection (0 = unvisited, 1 = visiting, 2 = done)
  const state = new Map();
  const stack = [];
  const reportedCycles = new Set();

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const idx = stack.indexOf(next);
        const cyclePath = [...stack.slice(idx), next].join(" -> ");
        if (!reportedCycles.has(cyclePath)) {
          reportedCycles.add(cyclePath);
          failures.push(`Workspace dependency cycle detected: ${cyclePath}`);
        }
      } else if (nextState === 0) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const pkgName of graph.keys()) {
    if ((state.get(pkgName) ?? 0) === 0) {
      dfs(pkgName);
    }
  }

  if (failures.length === 0) {
    console.log(
      `[arch-lint] OK Workspace DAG: ${meta.size} package(s), ${edgeCount} workspace edge(s), 0 cycle(s), 0 reverse dep(s).`,
    );
  } else {
    for (const msg of failures) {
      console.error(`[arch-lint] FAIL (Workspace DAG) ${msg}`);
    }
  }
  return failures.length;
}

// ============================================================================
// 2. Desktop Feature Boundary Check (Bulletproof React Public API Rule)
// ============================================================================
function extractRelativeImports(content) {
  const results = [];
  const lines = content.split(/\r?\n/);
  const staticRe = /\b(?:import|export)\b[^"'`]*?\bfrom\s*["'](\.[^"']+)["']/g;
  const sideEffectRe = /^\s*import\s+["'](\.[^"']+)["']/g;
  const dynamicRe = /\bimport\s*\(\s*["'](\.[^"']+)["']\s*\)/g;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (line.includes("arch-lint-ignore")) continue;
    for (const re of [staticRe, sideEffectRe, dynamicRe]) {
      re.lastIndex = 0;
      for (const match of line.matchAll(re)) {
        results.push({ specifier: match[1], line: idx + 1, text: line.trim() });
      }
    }
  }
  return results;
}

function checkDesktopFeatureBoundaries() {
  const failures = [];
  const webSrcDir = path.join(rootDir, "apps", "web", "src");
  const featuresDir = path.join(webSrcDir, "features");
  const sharedLayerDirs = [path.join(webSrcDir, "components"), path.join(webSrcDir, "lib")];
  const tsSkipDirs = new Set(["__tests__", "test", "tests"]);
  const isProdTs = (name) => /\.(ts|tsx)$/.test(name) && !/(\.test\.|\.spec\.|_test\.)/.test(name);

  // 2a. Cross-feature deep import check in apps/web/src/features/**
  const featureFiles = walkFiles(featuresDir, { skipDirs: tsSkipDirs, fileFilter: isProdTs });
  for (const file of featureFiles) {
    const content = fs.readFileSync(file, "utf8");
    if (content.includes("arch-lint-ignore-file")) continue;

    const relFromFeatures = toPosix(path.relative(featuresDir, file));
    const srcFeature = relFromFeatures.split("/")[0];
    const relFile = relToRoot(file);

    for (const imp of extractRelativeImports(content)) {
      const resolved = path.resolve(path.dirname(file), imp.specifier);
      const targetRelFromFeatures = toPosix(path.relative(featuresDir, resolved));

      // Outside features/ is fine (e.g., ../../stores/, ../../components/, ../../lib/)
      if (targetRelFromFeatures.startsWith("..") || path.isAbsolute(targetRelFromFeatures)) {
        continue;
      }

      const parts = targetRelFromFeatures.split("/");
      const targetFeature = parts[0];
      if (!targetFeature || targetFeature === srcFeature) {
        continue;
      }

      // Only the feature root or its index.ts(x) barrel is allowed as cross-feature Public API
      const isPublicIndex =
        parts.length === 1 ||
        (parts.length === 2 &&
          (parts[1] === "index" || parts[1] === "index.ts" || parts[1] === "index.tsx"));

      if (!isPublicIndex) {
        failures.push(
          `${relFile}:${imp.line}: cross-feature deep import "${imp.specifier}" bypasses "${targetFeature}/index.ts"`,
        );
      }
    }
  }

  // 2b. Reverse import check: components/** and lib/** must not import from features/**
  let sharedFileCount = 0;
  for (const sharedDir of sharedLayerDirs) {
    const sharedFiles = walkFiles(sharedDir, { skipDirs: tsSkipDirs, fileFilter: isProdTs });
    sharedFileCount += sharedFiles.length;
    for (const file of sharedFiles) {
      const content = fs.readFileSync(file, "utf8");
      if (content.includes("arch-lint-ignore-file")) continue;
      const relFile = relToRoot(file);

      for (const imp of extractRelativeImports(content)) {
        const resolved = path.resolve(path.dirname(file), imp.specifier);
        const relFromFeatures = toPosix(path.relative(featuresDir, resolved));
        const targetsFeatures =
          relFromFeatures === "" ||
          (!relFromFeatures.startsWith("..") && !path.isAbsolute(relFromFeatures));
        if (targetsFeatures) {
          failures.push(
            `${relFile}:${imp.line}: shared layer must not import feature module "${imp.specifier}"`,
          );
        }
      }
    }
  }

  if (failures.length === 0) {
    console.log(
      `[arch-lint] OK Feature boundaries: ${featureFiles.length} feature file(s) & ${sharedFileCount} shared file(s) scanned, 0 violation(s).`,
    );
  } else {
    for (const msg of failures) {
      console.error(`[arch-lint] FAIL (Feature Boundary) ${msg}`);
    }
  }
  return failures.length;
}

// ============================================================================
// 3. Cross-Language TS <-> Rust JSON-RPC Contract Consistency Check
// ============================================================================
function checkRpcContract() {
  const failures = [];
  const rpcTsPath = path.join(rootDir, "packages", "shared", "src", "rpc.ts");
  const handlersDir = path.join(rootDir, "crates", "host-core", "src", "handlers");
  const handlersModPath = path.join(handlersDir, "mod.rs");

  if (!fs.existsSync(rpcTsPath)) {
    console.error(`[arch-lint] FAIL (RPC Contract) Missing ${relToRoot(rpcTsPath)}`);
    return 1;
  }
  if (!fs.existsSync(handlersDir)) {
    console.error(`[arch-lint] FAIL (RPC Contract) Missing ${relToRoot(handlersDir)}`);
    return 1;
  }

  // Extract TS HostRpcMethods keys
  const rpcTs = fs.readFileSync(rpcTsPath, "utf8");
  const ifaceMatch = rpcTs.match(/export interface HostRpcMethods\s*\{([\s\S]*?)\r?\n\}/);
  if (!ifaceMatch) {
    console.error(
      `[arch-lint] FAIL (RPC Contract) Could not locate "export interface HostRpcMethods" in ${relToRoot(rpcTsPath)}`,
    );
    return 1;
  }

  const tsMethods = new Set();
  for (const line of ifaceMatch[1].split(/\r?\n/)) {
    if (line.includes("arch-lint-notification")) continue;
    const match = line.match(/^\s*"([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)"\s*:/);
    if (!match) continue;
    if (EXPLICIT_NOTIFICATION_METHODS.has(match[1])) continue;
    tsMethods.add(match[1]);
  }

  // Extract Rust routed prefixes from handlers/mod.rs using brace-balanced block extraction
  const rustPrefixes = new Set();
  if (fs.existsSync(handlersModPath)) {
    const modContent = fs.readFileSync(handlersModPath, "utf8");
    const matchHeader = modContent.match(/fn dispatch_inner[\s\S]*?match prefix\s*\{/);
    if (matchHeader && matchHeader.index !== undefined) {
      const startIdx = matchHeader.index + matchHeader[0].length;
      let depth = 1;
      let endIdx = startIdx;
      while (endIdx < modContent.length && depth > 0) {
        const ch = modContent[endIdx];
        if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
        endIdx += 1;
      }
      const matchBlock = modContent.slice(startIdx, endIdx - 1);
      for (const m of matchBlock.matchAll(/"([a-zA-Z0-9_]+)"/g)) {
        rustPrefixes.add(m[1]);
      }
    }
  }

  // Extract Rust handled method arms from handlers/*.rs
  const rustMethods = new Set();
  const handlerFiles = walkFiles(handlersDir, {
    fileFilter: (name) => name.endsWith(".rs") && name !== "mod.rs" && !name.endsWith("_test.rs"),
  });

  const armRegex =
    /"([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)"(?:\s*\|\s*"[a-zA-Z0-9_]+\.[a-zA-Z0-9_]+")*(?:\s+if\b[^;{}]*?)?\s*=>/g;
  for (const file of handlerFiles) {
    const content = fs.readFileSync(file, "utf8");
    for (const armMatch of content.matchAll(armRegex)) {
      for (const methodMatch of armMatch[0].matchAll(/"([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)"/g)) {
        rustMethods.add(methodMatch[1]);
      }
    }
  }

  const missingInRust = [...tsMethods].filter((m) => !rustMethods.has(m)).sort();
  for (const method of missingInRust) {
    failures.push(
      `RPC method "${method}" declared in packages/shared/src/rpc.ts is missing in crates/host-core/src/handlers/*.rs`,
    );
  }

  if (rustPrefixes.size > 0) {
    const missingPrefixes = new Set();
    for (const method of tsMethods) {
      const prefix = method.split(".")[0];
      if (!rustPrefixes.has(prefix)) {
        missingPrefixes.add(prefix);
      }
    }
    for (const prefix of [...missingPrefixes].sort()) {
      failures.push(
        `RPC prefix "${prefix}" declared in packages/shared/src/rpc.ts is not routed in crates/host-core/src/handlers/mod.rs`,
      );
    }
  }

  const extraInRust = [...rustMethods].filter((m) => !tsMethods.has(m)).sort();
  if (extraInRust.length > 0) {
    console.warn(
      `[arch-lint] WARN (RPC Contract) ${extraInRust.length} Rust handler method(s) not declared in TS HostRpcMethods: ${extraInRust.join(", ")}`,
    );
  }

  if (failures.length === 0) {
    console.log(
      `[arch-lint] OK TS <-> Rust RPC contract: ${tsMethods.size} TS method(s) verified against ${rustMethods.size} Rust handler arm(s) across ${handlerFiles.length} handler module(s).`,
    );
  } else {
    for (const msg of failures) {
      console.error(`[arch-lint] FAIL (RPC Contract) ${msg}`);
    }
  }
  return failures.length;
}

// ============================================================================
// 4. Production Source File Size Baseline Ratchet
// ============================================================================
function checkFileSizeRatchet() {
  const failures = [];
  const skipDirs = new Set([
    "node_modules",
    "dist",
    "out",
    "target",
    "test",
    "tests",
    "__tests__",
    "coverage",
    ".git",
    ".vite",
    "resources",
  ]);

  const isProductionSource = (name) =>
    /\.(ts|tsx|rs|js|mjs|cjs)$/.test(name) && !/(\.test\.|_test\.|\.spec\.|^tests\.rs$)/.test(name);

  const stats = [];
  for (const base of ["apps", "packages", "crates"]) {
    const files = walkFiles(path.join(rootDir, base), {
      skipDirs,
      fileFilter: isProductionSource,
    });
    for (const full of files) {
      const rel = relToRoot(full);
      const content = fs.readFileSync(full, "utf8");
      const lines = content.split(/\r?\n/).length;
      const legacyLimit = LEGACY_LINE_LIMITS[rel];
      const limit = legacyLimit ?? DEFAULT_MAX_LINES;
      stats.push({ rel, lines, limit, isLegacy: legacyLimit !== undefined });

      if (lines > limit) {
        const kind =
          legacyLimit !== undefined ? "legacy ratchet ceiling" : "default new-file limit";
        failures.push(`${rel}: ${lines} lines exceeds ${kind} (${limit} lines)`);
      }
    }
  }

  stats.sort((a, b) => b.lines - a.lines);

  if (showReport) {
    console.log("[arch-lint] Top 15 largest production source files:");
    for (const item of stats.slice(0, 15)) {
      const tag = item.isLegacy ? `ratchet<=${item.limit}` : `limit<=${item.limit}`;
      console.log(`  ${String(item.lines).padStart(6)} lines  [${tag.padEnd(14)}]  ${item.rel}`);
    }
    const graduated = stats.filter((s) => s.isLegacy && s.lines <= DEFAULT_MAX_LINES);
    if (graduated.length > 0) {
      console.log(
        `[arch-lint] Info: ${graduated.length} legacy file(s) are now <= ${DEFAULT_MAX_LINES} lines and can be removed from LEGACY_LINE_LIMITS:`,
      );
      for (const item of graduated) {
        console.log(`  - ${item.rel} (${item.lines} lines)`);
      }
    }
  }

  if (failures.length === 0) {
    console.log(
      `[arch-lint] OK File size ratchet: ${stats.length} production source file(s) scanned (default limit: ${DEFAULT_MAX_LINES} lines, ${Object.keys(LEGACY_LINE_LIMITS).length} legacy allowlisted), 0 violation(s).`,
    );
  } else {
    for (const msg of failures) {
      console.error(`[arch-lint] FAIL (File Size Ratchet) ${msg}`);
    }
  }
  return failures.length;
}

// ============================================================================
// 5. Single-Protocol Control-Plane Guard (Unified ipcMain.handle Enforcement)
// ============================================================================
function checkSingleProtocolGuard() {
  const failures = [];
  const scanDirs = [
    path.join(rootDir, "apps", "server", "src"),
    path.join(rootDir, "apps", "desktop", "electron", "main"),
  ];
  const allowedRelPath = "apps/desktop/electron/main/ipcBridge.ts";

  const tsFiles = [];
  for (const dir of scanDirs) {
    if (!fs.existsSync(dir)) {
      console.error(`[arch-lint] FAIL (Single Protocol Guard) Missing ${relToRoot(dir)}`);
      return 1;
    }
    walkFiles(
      dir,
      {
        skipDirs: new Set(["__tests__", "test", "tests"]),
        fileFilter: (name) => name.endsWith(".ts") && !/(\.test\.|\.spec\.|_test\.)/.test(name),
      },
      tsFiles,
    );
  }

  const handleCallRe = /\bipcMain\.handle\s*\(/g;
  const unifiedChannelRe = /\bipcMain\.handle\s*\(\s*AGY_RPC_IPC_CHANNEL\b/;
  const matches = [];

  for (const file of tsFiles) {
    const rel = relToRoot(file);
    const content = fs.readFileSync(file, "utf8");
    const lines = content.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
      handleCallRe.lastIndex = 0;
      for (const _m of line.matchAll(handleCallRe)) {
        const isUnified = rel === allowedRelPath && unifiedChannelRe.test(line);
        matches.push({ rel, line: idx + 1, text: trimmed, isUnified });
        if (!isUnified) {
          failures.push(
            `${rel}:${idx + 1}: forbidden raw ipcMain.handle(...) outside unified AGY_RPC_IPC_CHANNEL dispatcher ("${trimmed}")`,
          );
        }
      }
    }
  }

  const unifiedMatches = matches.filter((m) => m.isUnified);
  if (unifiedMatches.length !== 1) {
    failures.push(
      `Expected exactly 1 unified ipcMain.handle(AGY_RPC_IPC_CHANNEL, ...) registration in ${allowedRelPath}, found ${unifiedMatches.length}`,
    );
  }

  if (failures.length === 0) {
    console.log(
      `[arch-lint] OK Single-protocol guard: ${tsFiles.length} main-process file(s) scanned, exactly 1 unified ipcMain.handle(AGY_RPC_IPC_CHANNEL) in ${allowedRelPath}.`,
    );
  } else {
    for (const msg of failures) {
      console.error(`[arch-lint] FAIL (Single Protocol Guard) ${msg}`);
    }
  }
  return failures.length;
}

// ============================================================================
// 6. Server Zero-Electron Guard (Pure Node @agy-desktop/server Enforcement)
// ============================================================================
function checkServerZeroElectronGuard() {
  const failures = [];
  const serverDir = path.join(rootDir, "apps", "server");
  const serverSrcDir = path.join(serverDir, "src");
  const serverPkgPath = path.join(serverDir, "package.json");
  const serverViteCfgPath = path.join(serverDir, "vite.config.ts");

  if (!fs.existsSync(serverSrcDir)) {
    console.error(`[arch-lint] FAIL (Server Zero-Electron) Missing ${relToRoot(serverSrcDir)}`);
    return 1;
  }

  const srcFiles = walkFiles(serverSrcDir, {
    skipDirs: new Set(["__tests__", "test", "tests"]),
    fileFilter: (name) =>
      /\.(ts|tsx|js|mjs|cjs)$/.test(name) && !/(\.test\.|\.spec\.|_test\.)/.test(name),
  });

  const staticElectronRe = /\b(?:import|export)\b[^"'`]*?\bfrom\s*["']electron["']/;
  const sideEffectElectronRe = /^\s*import\s+["']electron["']/;
  const dynamicElectronRe = /\b(?:import|require)\s*\(\s*["']electron["']\s*\)/;
  const globalNamespaceRe = /\bElectron\.[A-Z]/;

  for (const file of srcFiles) {
    const rel = relToRoot(file);
    const content = fs.readFileSync(file, "utf8");
    const lines = content.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

      if (
        staticElectronRe.test(line) ||
        sideEffectElectronRe.test(line) ||
        dynamicElectronRe.test(line)
      ) {
        failures.push(
          `${rel}:${idx + 1}: forbidden "electron" import in @agy-desktop/server ("${trimmed}")`,
        );
      } else if (globalNamespaceRe.test(line)) {
        failures.push(
          `${rel}:${idx + 1}: forbidden global Electron.* type reference in @agy-desktop/server ("${trimmed}")`,
        );
      }
    }
  }

  if (fs.existsSync(serverPkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(serverPkgPath, "utf8"));
    for (const sectionName of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ]) {
      const section = pkg[sectionName];
      if (section && typeof section === "object" && "electron" in section) {
        failures.push(`apps/server/package.json: forbidden "electron" entry in ${sectionName}`);
      }
    }
  }

  if (fs.existsSync(serverViteCfgPath)) {
    const viteCfg = fs.readFileSync(serverViteCfgPath, "utf8");
    if (/\belectron\s*:\s*/.test(viteCfg)) {
      failures.push(
        `apps/server/vite.config.ts: forbidden "electron" alias (server must remain pure Node)`,
      );
    }
  }

  if (failures.length === 0) {
    console.log(
      `[arch-lint] OK Server zero-Electron guard: ${srcFiles.length} server source file(s), package.json & vite.config.ts verified, 0 Electron reference(s).`,
    );
  } else {
    for (const msg of failures) {
      console.error(`[arch-lint] FAIL (Server Zero-Electron) ${msg}`);
    }
  }
  return failures.length;
}

// ============================================================================
// Main Entrypoint
// ============================================================================
let totalFailures = 0;
totalFailures += checkWorkspaceDag();
totalFailures += checkDesktopFeatureBoundaries();
totalFailures += checkRpcContract();
totalFailures += checkFileSizeRatchet();
totalFailures += checkSingleProtocolGuard();
totalFailures += checkServerZeroElectronGuard();

if (totalFailures > 0) {
  console.error(`[arch-lint] Failed with ${totalFailures} architecture violation(s).`);
  process.exit(1);
}
console.log("[arch-lint] All architecture & contract checks passed.");
