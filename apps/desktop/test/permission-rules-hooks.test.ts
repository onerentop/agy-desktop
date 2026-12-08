import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RustHostClient } from "../../server/src/hostClient.ts";
import { assertTrustedIpcSender } from "../../server/src/ipc.ts";
import {
  doesHookMatch,
  getLifecycleHooksSnapshot,
  isSafeHookMatcherRegex,
  loadLifecycleHooks,
  resolveSafeHooksPathWithinRoot,
  revokeProjectLifecycleHooksTrust,
  saveLifecycleHookConfig,
  trustProjectLifecycleHooks,
  validateLifecycleHookConfig,
} from "../../server/src/lifecycleHooksService.ts";
import { deriveSuggestedPermissionRule } from "../../web/src/features/approvals/permissionRuleDraft.ts";
import { SECURITY_PRESET_PACKS } from "../../web/src/features/settings/securityRulePresets.ts";
import { getDefaultAppRendererIndexFileUrl } from "../electron/main/security.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function resolveFreshHostCoreBinary(): string | undefined {
  const exeName =
    process.platform === "win32" ? "agy-desktop-host-core.exe" : "agy-desktop-host-core";
  const candidates = [
    path.resolve(process.cwd(), "..", "..", "target", "debug", exeName),
    path.resolve(process.cwd(), "..", "..", "target", "release", exeName),
    path.resolve(process.cwd(), "target", "debug", exeName),
    path.resolve(process.cwd(), "target", "release", exeName),
  ].filter((p) => fs.existsSync(p));
  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0];
}

describe("P0-1 Declarative Permission Rules & Lifecycle Hooks Security", () => {
  it("guards all newly registered permissions:* and hooks:* IPC handlers with assertTrustedIpcSender", () => {
    const ipcDir = path.resolve(process.cwd(), "../server/src/ipc");
    const ipcContextSource = fs.readFileSync(path.join(ipcDir, "context.ts"), "utf8");
    expect(ipcContextSource).toContain("assertTrustedIpcSender(ev)");

    const ipcFiles = [
      path.resolve(process.cwd(), "../server/src/ipc.ts"),
      ...fs
        .readdirSync(ipcDir)
        .filter((f) => f.endsWith(".ts"))
        .map((f) => path.join(ipcDir, f)),
    ];
    const ipcSource = ipcFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
    const requiredChannels = [
      "permissions:listRules",
      "permissions:upsertRule",
      "permissions:deleteRule",
      "permissions:toggleRule",
      "permissions:dryRun",
      "hooks:getSnapshot",
      "hooks:saveConfig",
      "hooks:trustProject",
      "hooks:revokeProjectTrust",
    ];
    for (const channel of requiredChannels) {
      const idx = ipcSource.indexOf(`"${channel}"`);
      expect(idx, `Missing IPC channel registration: ${channel}`).toBeGreaterThan(-1);
      const before = ipcSource.slice(Math.max(0, idx - 32), idx);
      const after = ipcSource.slice(idx, idx + 450);
      const usesTrustedHelper = /handleTrusted\s*\(\s*$/.test(before);
      const callsGuardDirectly = after.includes("assertTrustedIpcSender(ev)");
      expect(
        usesTrustedHelper || callsGuardDirectly,
        `IPC channel '${channel}' must be registered via handleTrusted(...) or call assertTrustedIpcSender(ev)`,
      ).toBe(true);
    }

    // Fail-closed runtime verification on assertTrustedIpcSender
    const prevDevUrl = process.env.ELECTRON_RENDERER_URL;
    const defaultRendererUrl = getDefaultAppRendererIndexFileUrl();
    delete process.env.ELECTRON_RENDERER_URL;
    try {
      expect(() => assertTrustedIpcSender(undefined)).toThrow(/rejected/i);
      expect(() => assertTrustedIpcSender({ senderFrame: { url: "" } })).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "https://evil.example/app" } }),
      ).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: "file:///app/renderer/index.html" } }),
      ).toThrow(/rejected/i);
      expect(() =>
        assertTrustedIpcSender({ senderFrame: { url: defaultRendererUrl } }),
      ).not.toThrow();
    } finally {
      if (prevDevUrl !== undefined) {
        process.env.ELECTRON_RENDERER_URL = prevDevUrl;
      }
    }
  });

  it("enforces strict JSON Schema and regex validation on hooks.json configs", () => {
    const valid = validateLifecycleHookConfig({
      hooks: [
        {
          id: "guard-env",
          event: "PreToolUse",
          matcher: "^read",
          command: 'node -e "process.exit(0)"',
          timeoutMs: 5000,
          enabled: true,
          failClosed: true,
        },
        {
          event: "Stop",
          command: "echo done",
          enabled: false,
        },
      ],
    });
    expect(valid.hooks).toHaveLength(2);
    expect(valid.hooks[0]?.failClosed).toBe(true);
    expect(valid.hooks[1]?.enabled).toBe(false);

    // Reject unknown top-level / item fields (.strict())
    expect(() =>
      validateLifecycleHookConfig({
        hooks: [],
        maliciousExtra: true,
      }),
    ).toThrow(/Invalid hooks\.json schema/i);

    expect(() =>
      validateLifecycleHookConfig({
        hooks: [
          {
            event: "PreToolUse",
            command: "echo hi",
            shell: "/bin/sh",
          },
        ],
      }),
    ).toThrow(/Invalid hooks\.json schema/i);

    // Reject invalid event, empty command, out-of-range timeout, and invalid regex matcher
    expect(() =>
      validateLifecycleHookConfig({
        hooks: [{ event: "OnBoot", command: "echo hi" }],
      }),
    ).toThrow(/Invalid hooks\.json schema/i);

    expect(() =>
      validateLifecycleHookConfig({
        hooks: [{ event: "PreToolUse", command: "   " }],
      }),
    ).toThrow(/Invalid hooks\.json schema/i);

    expect(() =>
      validateLifecycleHookConfig({
        hooks: [{ event: "PreToolUse", command: "echo hi", timeoutMs: 10 }],
      }),
    ).toThrow(/Invalid hooks\.json schema/i);

    expect(() =>
      validateLifecycleHookConfig({
        hooks: [{ event: "PreToolUse", matcher: "[unclosed", command: "echo hi" }],
      }),
    ).toThrow(/Invalid hook matcher regex/i);
  });

  it("enforces workspace root boundaries, rejects traversal/symlinks, and keeps untrusted project hooks fail-closed", () => {
    const userDataDir = makeTempDir("agy-hooks-userdata-");
    const allowedProjectDir = makeTempDir("agy-hooks-proj-");
    const outsiderDir = makeTempDir("agy-hooks-outsider-");
    const trustStorePath = path.join(userDataDir, "trusted-workspace-scripts.json");

    // 1. Path segment traversal guard
    expect(() => resolveSafeHooksPathWithinRoot(allowedProjectDir, ["..", "escape.json"])).toThrow(
      /Invalid relative hooks path segment/i,
    );

    // 2. Reject project writes outside registered workspace roots
    expect(() =>
      saveLifecycleHookConfig({
        scope: "project",
        userDataDir,
        projectPath: outsiderDir,
        allowedProjectRoots: [allowedProjectDir],
        trustStorePath,
        config: {
          hooks: [{ event: "PreToolUse", command: "echo pwn" }],
        },
      }),
    ).toThrow(/outside registered workspace roots/i);

    // 3. Global save writes strictly to <userDataDir>/hooks.json
    const globalSnap = saveLifecycleHookConfig({
      scope: "global",
      userDataDir,
      trustStorePath,
      config: {
        hooks: [
          { id: "g1", event: "PostToolUse", command: "echo global", enabled: true },
          { id: "g2", event: "Stop", command: "echo disabled", enabled: false },
        ],
      },
    });
    expect(path.resolve(globalSnap.globalPath)).toBe(
      path.resolve(path.join(userDataDir, "hooks.json")),
    );
    expect(globalSnap.globalExists).toBe(true);
    // Editor snapshot retains disabled hooks for toggling
    expect(globalSnap.globalConfig.hooks).toHaveLength(2);
    // Runtime loader skips disabled hooks
    const loadedGlobal = loadLifecycleHooks(null, { globalHooksPath: globalSnap.globalPath });
    expect(loadedGlobal).toHaveLength(1);
    expect(loadedGlobal[0]?.id).toBe("g1");

    // 4. Project save writes strictly to <projectPath>/.agy/hooks.json and stays fail-closed until trusted
    const projSnapBeforeTrust = saveLifecycleHookConfig({
      scope: "project",
      userDataDir,
      projectPath: allowedProjectDir,
      allowedProjectRoots: [allowedProjectDir],
      trustStorePath,
      config: {
        hooks: [{ id: "p1", event: "PreToolUse", matcher: "^execute", command: "echo check" }],
      },
    });
    expect(projSnapBeforeTrust.projectExists).toBe(true);
    expect(projSnapBeforeTrust.projectTrusted).toBe(false);
    expect(projSnapBeforeTrust.projectSha256).toBeTruthy();

    // Runtime must skip untrusted project hooks (fail-closed)
    let skippedNotice = false;
    const untrustedLoaded = loadLifecycleHooks(allowedProjectDir, {
      globalHooksPath: path.join(userDataDir, "nonexistent.json"),
      onUntrustedSkipped: () => {
        skippedNotice = true;
      },
    });
    expect(untrustedLoaded).toHaveLength(0);
    expect(skippedNotice).toBe(true);

    // 5. Explicit trust enables project hooks; tampering/editing invalidates SHA-256 back to fail-closed
    const { snapshot: trustedSnap } = trustProjectLifecycleHooks({
      userDataDir,
      projectPath: allowedProjectDir,
      allowedProjectRoots: [allowedProjectDir],
      trustStorePath,
    });
    expect(trustedSnap.projectTrusted).toBe(true);

    const editedSnap = saveLifecycleHookConfig({
      scope: "project",
      userDataDir,
      projectPath: allowedProjectDir,
      allowedProjectRoots: [allowedProjectDir],
      trustStorePath,
      config: {
        hooks: [{ id: "p1", event: "PreToolUse", matcher: "^execute", command: "echo modified" }],
      },
    });
    expect(editedSnap.projectTrusted).toBe(false);

    // Re-trust then revoke
    trustProjectLifecycleHooks({
      userDataDir,
      projectPath: allowedProjectDir,
      allowedProjectRoots: [allowedProjectDir],
      trustStorePath,
    });
    const revokedSnap = revokeProjectLifecycleHooksTrust({
      userDataDir,
      projectPath: allowedProjectDir,
      allowedProjectRoots: [allowedProjectDir],
      trustStorePath,
    });
    expect(revokedSnap.projectTrusted).toBe(false);

    // 6. Symlink escape inside `.agy/hooks.json` must be rejected when OS permits symlinks
    const symlinkProj = makeTempDir("agy-hooks-symlink-proj-");
    const agySubdir = path.join(symlinkProj, ".agy");
    fs.mkdirSync(agySubdir, { recursive: true });
    const outsideTarget = path.join(outsiderDir, "evil.json");
    fs.writeFileSync(outsideTarget, JSON.stringify({ hooks: [] }), "utf8");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(outsideTarget, path.join(agySubdir, "hooks.json"));
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows environments without Developer Mode may disallow symlink creation
    }
    if (symlinkCreated) {
      expect(() =>
        getLifecycleHooksSnapshot({
          userDataDir,
          projectPath: symlinkProj,
          allowedProjectRoots: [symlinkProj],
          trustStorePath,
        }),
      ).toThrow(/Symlinks are forbidden/i);
    }
  });

  it("derives safe suggested permission rule drafts from approval requests without over-broadening compound commands", () => {
    const safeCmd = deriveSuggestedPermissionRule({
      toolKind: "execute",
      toolTitle: "run_command",
      rawInput: { CommandLine: "pnpm test -- --run" },
    });
    expect(safeCmd.toolKind).toBe("execute");
    expect(safeCmd.pattern).toBe("pnpm test*");

    const compoundCmd = deriveSuggestedPermissionRule({
      toolKind: "execute",
      toolTitle: "run_command",
      rawInput: { CommandLine: "pnpm test && rm -rf ./tmp" },
    });
    expect(compoundCmd.pattern).toBe("pnpm test && rm -rf ./tmp");

    const envRead = deriveSuggestedPermissionRule({
      toolKind: "read",
      toolTitle: "read_file",
      rawInput: { Path: "D:\\workspace\\repo\\.env.local" },
    });
    expect(envRead.toolKind).toBe("read");
    expect(envRead.pattern).toBe("**/.env*");

    const editWrite = deriveSuggestedPermissionRule({
      toolKind: "write",
      toolTitle: "write_file",
      rawInput: { TargetFile: "src/app.ts" },
    });
    expect(editWrite.toolKind).toBe("edit");
    expect(editWrite.pattern).toBe("src/app.ts");
  });

  it("round-trips declarative permission rules and dryRun through Rust host-core RPC", async () => {
    const dbDir = makeTempDir("agy-host-perm-rules-");
    const dbPath = path.join(dbDir, "test.sqlite");
    const client = new RustHostClient({ dbPath, binaryPath: resolveFreshHostCoreBinary() });
    client.start();
    try {
      const proj = await client.call("project.openOrCreate", {
        rootPath: path.join(dbDir, "repo"),
        name: "Repo",
      });
      const sess = await client.call("session.create", {
        projectId: proj.id,
        title: "FullAccessSession",
        mode: "agent",
        permissionMode: "full-access",
      });

      const denyEnv = await client.call("permission.upsertRule", {
        scope: "global",
        effect: "deny",
        toolKind: "read",
        pattern: "**/.env*",
        description: "Block secrets",
        priority: 10,
      });
      expect(denyEnv.id).toBeTruthy();

      const rules = await client.call("permission.listRules", { projectId: proj.id });
      expect(rules.some((r) => r.id === denyEnv.id)).toBe(true);

      // Even in full-access mode, reading .env is denied by rule
      const evalDenied = await client.call("permission.evaluate", {
        sessionId: sess.id,
        toolKind: "read",
        toolTitle: "read_file",
        rawInput: { Path: "D:/repo/.env.production" },
      });
      expect(evalDenied.decision).toBe("deny");
      expect(evalDenied.matchedRuleId).toBe(denyEnv.id);

      // Dry-run matches same rule without mutating state
      const dryRes = await client.call("permission.dryRunRule", {
        projectId: proj.id,
        permissionMode: "full-access",
        toolKind: "read",
        toolTitle: "read_file",
        rawInput: { Path: "/D:/repo/.env" },
      });
      expect(dryRes.decision).toBe("deny");
      expect(dryRes.matchedRuleId).toBe(denyEnv.id);

      // Disable rule -> falls back to allow for read-only tool
      const toggled = await client.call("permission.toggleRule", {
        id: denyEnv.id,
        enabled: false,
      });
      expect(toggled.enabled).toBe(false);

      const evalAfterDisable = await client.call("permission.evaluate", {
        sessionId: sess.id,
        toolKind: "read",
        toolTitle: "read_file",
        rawInput: { Path: "D:/repo/.env.production" },
      });
      expect(evalAfterDisable.decision).toBe("allow");

      const deleted = await client.call("permission.deleteRule", { id: denyEnv.id });
      expect(deleted.ok).toBe(true);
    } finally {
      await client.stop();
    }
  });

  it("fails closed when allowedProjectRoots is empty, rejects broken symlinks, and blocks ReDoS hook matchers", () => {
    const userDataDir = makeTempDir("agy-hooks-reg-ud-");
    const projDir = makeTempDir("agy-hooks-reg-proj-");

    // 1. allowedProjectRoots = [] must fail-closed (never fail-open)
    expect(() =>
      saveLifecycleHookConfig({
        scope: "project",
        userDataDir,
        projectPath: projDir,
        allowedProjectRoots: [],
        config: { hooks: [{ event: "PreToolUse", command: "echo hi" }] },
      }),
    ).toThrow(/outside registered workspace roots/i);
    expect(() =>
      getLifecycleHooksSnapshot({
        userDataDir,
        projectPath: projDir,
        allowedProjectRoots: [],
      }),
    ).toThrow(/outside registered workspace roots/i);

    // 2. Broken symlink must be rejected by lstatSync even when fs.existsSync returns false
    const agyDir = path.join(projDir, ".agy");
    fs.mkdirSync(agyDir, { recursive: true });
    const hooksFile = path.join(agyDir, "hooks.json");
    const nonExistentTarget = path.join(projDir, "does-not-exist-target.json");
    let realBrokenSymlinkCreated = false;
    try {
      fs.symlinkSync(nonExistentTarget, hooksFile);
      realBrokenSymlinkCreated = true;
    } catch {
      // Fallback to lstatSync spy when OS denies unprivileged symlink creation
    }
    if (realBrokenSymlinkCreated) {
      expect(fs.existsSync(hooksFile)).toBe(false);
      expect(() => resolveSafeHooksPathWithinRoot(projDir, [".agy", "hooks.json"])).toThrow(
        /Symlinks are forbidden/i,
      );
    } else {
      const origLstat = fs.lstatSync;
      const spy = vi.spyOn(fs, "lstatSync").mockImplementation(((
        p: fs.PathLike,
        opts?: unknown,
      ) => {
        if (path.resolve(String(p)) === path.resolve(hooksFile)) {
          return {
            isSymbolicLink: () => true,
            isDirectory: () => false,
            isFile: () => false,
          } as fs.Stats;
        }
        return origLstat(p, opts as never);
      }) as typeof fs.lstatSync);
      try {
        expect(fs.existsSync(hooksFile)).toBe(false);
        expect(() => resolveSafeHooksPathWithinRoot(projDir, [".agy", "hooks.json"])).toThrow(
          /Symlinks are forbidden/i,
        );
      } finally {
        spy.mockRestore();
      }
    }

    // 3. ReDoS guard: reject overlong matchers, nested quantifiers, quantified alternations, lookarounds, and backreferences
    expect(isSafeHookMatcherRegex("a".repeat(201)).ok).toBe(false);
    for (const redosPattern of [
      "(a+)+",
      "(?:foo|bar*)+",
      "([a-z]+){2,}",
      "(foo)\\1",
      "(a|aa)+",
      "(?=foo)bar",
      ".*.*a",
      "a{1,50}",
    ]) {
      expect(isSafeHookMatcherRegex(redosPattern).ok, `expected unsafe: ${redosPattern}`).toBe(
        false,
      );
      expect(() =>
        validateLifecycleHookConfig({
          hooks: [{ event: "PreToolUse", matcher: redosPattern, command: "echo hi" }],
        }),
      ).toThrow(/Invalid hook matcher regex/i);
    }

    // Safe regex still accepted and target truncation in doesHookMatch works safely
    expect(isSafeHookMatcherRegex("^(edit|write)\\s+src/").ok).toBe(true);
    const matched = doesHookMatch(
      { event: "PreToolUse", matcher: "^execute", command: "echo ok" },
      {
        event: "PreToolUse",
        sessionId: "s1",
        projectPath: null,
        toolKind: "execute",
        toolTitle: "x".repeat(5000),
      },
    );
    expect(matched).toBe(true);
  });

  it("provides the hassle-free dev preset pack with guardrails before wildcard allow", async () => {
    const pack = SECURITY_PRESET_PACKS.find((p) => p.id === "preset-hassle-free-dev");
    expect(pack).toBeDefined();
    expect(pack?.featured).toBe(true);

    const rules = pack?.rules ?? [];
    const allowWildcardIdx = rules.findIndex(
      (r) => r.effect === "allow" && r.toolKind === "*" && r.pattern === "*",
    );
    expect(allowWildcardIdx).toBeGreaterThan(0);
    for (let i = 0; i < allowWildcardIdx; i += 1) {
      expect(["deny", "ask"]).toContain(rules[i]?.effect);
    }

    const binPath = resolveFreshHostCoreBinary();
    if (!binPath) return;

    const dbDir = makeTempDir("agy-hassle-free-preset-");
    const dbPath = path.join(dbDir, "test.sqlite");
    const host = new RustHostClient({ dbPath, binaryPath: binPath });
    host.start();
    try {
      const session = await host.call<{ id: string }>("session.create", {
        title: "HassleFreePresetTest",
        mode: "agent",
        permissionMode: "ask",
      });

      for (const rule of rules) {
        await host.call("permission.upsertRule", {
          scope: "global",
          projectId: null,
          effect: rule.effect,
          toolKind: rule.toolKind,
          pattern: rule.pattern,
          description: rule.description,
          enabled: true,
          priority: rule.priority,
        });
      }

      const evalCase = async (
        toolKind: string,
        toolTitle: string,
        rawInput?: Record<string, unknown>,
      ) =>
        host.call<{ decision: string }>("permission.evaluate", {
          sessionId: session.id,
          toolKind,
          toolTitle,
          rawInput,
        });

      expect(
        (await evalCase("execute", "run_command", { CommandLine: "pnpm -r test && git status" }))
          .decision,
      ).toBe("allow");
      expect(
        (
          await evalCase("execute", "run_command", {
            CommandLine: "pnpm -r test && git push origin master",
          })
        ).decision,
      ).toBe("ask");
      expect(
        (await evalCase("execute", "run_command", { CommandLine: "pnpm test && rm -rf /tmp/x" }))
          .decision,
      ).toBe("deny");
      expect(
        (
          await evalCase("execute", "run_command", {
            CommandLine: "Remove-Item -Recurse -Force ./dist",
          })
        ).decision,
      ).toBe("deny");
      expect((await evalCase("read", "read_file", { Path: ".env.local" })).decision).toBe("deny");
      expect((await evalCase("edit", "edit_file", { TargetFile: "src/index.ts" })).decision).toBe(
        "allow",
      );
    } finally {
      await host.stop();
    }
  });
});
