import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpProcessHost,
  type AcpSessionSlot,
  buildAgyArgs,
  extractChangedPaths,
  normalizeProfileBaseDir,
  normalizeRelativeReadPath,
  parseAuthorizationUrl,
  parseNativeErrorStepPayload,
  prepareProfile,
  resolveAgySpawnSpec,
  validateLoginResponse,
} from "../src/index.ts";
import { canonicalizeAcpToolKind } from "../src/session/updateHandler.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("antigravity-acp security hardening", () => {
  it("blocks cmd.exe metacharacters in .cmd/.bat spawn specs on Windows and validates agentName", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sec-args-"));
    tempDirs.push(base);
    const profile = prepareProfile(base);

    // Valid agentName passes
    expect(buildAgyArgs(profile, [], [], { agentName: "pi_default-1" })).toContain("pi_default-1");

    // Invalid agentName rejected (leading '-', illegal chars, >48 chars)
    for (const bad of ["-evil", "--flag", "bad name", "a&calc", "../escape", "a".repeat(49)]) {
      expect(() => buildAgyArgs(profile, [], [], { agentName: bad })).toThrow(/Invalid agentName/i);
    }

    if (process.platform === "win32") {
      // Safe .cmd works with /d /s /c + verbatim quoting
      const safe = resolveAgySpawnSpec("C:\\tools\\agy.cmd", ["acp", "--disable-telemetry"]);
      expect(safe.windowsVerbatimArguments).toBe(true);
      expect(safe.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
      expect(safe.args[3]).toBe('"C:\\tools\\agy.cmd acp --disable-telemetry"');

      // Metacharacters in binaryPath or args are rejected
      for (const badPath of [
        "C:\\tools\\agy&calc.cmd",
        "C:\\tools\\agy|whoami.bat",
        'C:\\tools\\agy"x.cmd',
        "C:\\tools\\agy%COMSPEC%.cmd",
      ]) {
        expect(() => resolveAgySpawnSpec(badPath, ["acp"])).toThrow(/metacharacters/i);
      }
      for (const badArg of [
        "foo&calc",
        "foo|bar",
        "foo>out",
        "foo<in",
        "foo^bar",
        "%TEMP%",
        "!VAR!",
        'bad"quote',
        "line1\nline2",
        "line1\rline2",
      ]) {
        expect(() => resolveAgySpawnSpec("C:\\tools\\agy.cmd", ["acp", badArg])).toThrow(
          /metacharacters/i,
        );
      }
    }
  });

  it("normalizes relative read paths and blocks directory traversal", () => {
    const root = path.resolve(os.tmpdir(), "agy-ws-root");
    expect(normalizeRelativeReadPath(root, "src/index.ts")).toBe(path.join("src", "index.ts"));
    expect(normalizeRelativeReadPath(root, "..foo/bar.ts")).toBe(path.join("..foo", "bar.ts"));
    expect(normalizeRelativeReadPath(root, path.join(root, "nested", "a.ts"))).toBe(
      path.join("nested", "a.ts"),
    );

    // Traversal attempts, UNC paths, and Windows reserved device names must return null
    expect(normalizeRelativeReadPath(root, "src/../../.env")).toBeNull();
    expect(normalizeRelativeReadPath(root, "..")).toBeNull();
    expect(normalizeRelativeReadPath(root, "../outside.txt")).toBeNull();
    expect(normalizeRelativeReadPath(root, path.resolve(root, "..", "secret.txt"))).toBeNull();
    expect(normalizeRelativeReadPath(root, "\\\\attacker\\share\\secret.txt")).toBeNull();
    expect(normalizeRelativeReadPath(root, "CON")).toBeNull();
    expect(normalizeRelativeReadPath(root, "nested/NUL.log")).toBeNull();
    expect(normalizeRelativeReadPath(root, "COM1")).toBeNull();
  });

  it("never falls through AcpProcessHost.resolveSlot when a non-empty unknown sessionId is given", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "agy-slot-"));
    tempDirs.push(base);
    const host = new AcpProcessHost({
      binaryPath: process.execPath,
      profile: prepareProfile(base),
      authMethod: "oauth-personal",
    });

    const slotA: AcpSessionSlot = {
      acpSessionId: "sess-a",
      handleSessionUpdate: () => {},
      handlePermissionRequest: async () => ({ outcome: { outcome: "cancelled" } }),
      handleElicitationRequest: async () => ({ action: "decline" }),
      handleReadTextFile: async () => ({ content: "" }),
      onRetryNotice: () => {},
      onHostExit: () => {},
      isTurnActive: () => true,
    };
    host.registerSession(slotA);

    const resolveSlot = (
      host as unknown as { resolveSlot: (sid?: string | null) => AcpSessionSlot | null }
    ).resolveSlot.bind(host);

    // Exact match works
    expect(resolveSlot("sess-a")).toBe(slotA);
    // Non-empty unknown sessionId MUST return null (no fall-through to single slot or active turn)
    expect(resolveSlot("sess-unknown")).toBeNull();
    // Missing/empty sessionId falls back to single slot when slots.size === 1
    expect(resolveSlot(null)).toBe(slotA);
    expect(resolveSlot(undefined)).toBe(slotA);
    expect(resolveSlot("")).toBe(slotA);

    // When slots.size > 1, omitting sessionId MUST fail closed (never guess an active slot)
    const slotB: AcpSessionSlot = {
      ...slotA,
      acpSessionId: "sess-b",
      isTurnActive: () => false,
    };
    host.registerSession(slotB);
    expect(resolveSlot("sess-a")).toBe(slotA);
    expect(resolveSlot("sess-b")).toBe(slotB);
    expect(resolveSlot(null)).toBeNull();
    expect(resolveSlot(undefined)).toBeNull();
    expect(resolveSlot("")).toBeNull();
  });

  it("enforces strict https: protocol on authorization URLs, OAuth callbacks, and validation_url", () => {
    // Dangerous protocols rejected in parseAuthorizationUrl
    for (const bad of [
      "http://accounts.google.com/o/oauth2/v2/auth",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=javascript:alert(1)",
      "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=file:///tmp/cb",
    ]) {
      expect(parseAuthorizationUrl(bad)).toBeNull();
    }

    // Valid https authorization URL with https redirect_uri succeeds
    const parsed = parseAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fexample.com%2Fcb&state=s1",
    );
    expect(parsed).not.toBeNull();
    expect(validateLoginResponse(parsed, "https://example.com/cb?code=abc&state=s1")).toBe(
      "https://example.com/cb?code=abc&state=s1",
    );
    expect(validateLoginResponse(null, "javascript:alert(1)?code=abc")).toBeNull();
    expect(validateLoginResponse(null, "file:///tmp/cb?code=abc")).toBeNull();
    expect(validateLoginResponse(null, "http://example.com/cb?code=abc")).toBeNull();

    // parseNativeErrorStepPayload strips non-https validation_url
    for (const dangerousUrl of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<h1>x</h1>",
      "http://insecure.example/verify",
    ]) {
      const payload = JSON.stringify({
        error: {
          code: 403,
          status: "PERMISSION_DENIED",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              domain: "cloudcode-pa.googleapis.com",
              reason: "VALIDATION_REQUIRED",
              metadata: { validation_url: dangerousUrl },
            },
          ],
        },
      });
      const outcome = parseNativeErrorStepPayload(payload, false);
      expect(outcome?.kind).toBe("validation_required");
      expect(outcome?.validationUrl).toBeUndefined();
      expect(outcome?.message).not.toContain(dangerousUrl);
    }
  });

  it("prevents recursive profiles/<slug>/profiles/<slug> directory nesting in prepareProfile", () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "agy-prof-guard-"));
    try {
      const p1 = prepareProfile(tmpBase, "default");
      expect(p1.geminiHome).toBe(path.join(tmpBase, "profiles", "default"));

      // Passing an existing profile dir or `profiles` dir must normalize back to tmpBase
      expect(normalizeProfileBaseDir(p1.geminiHome)).toBe(path.resolve(tmpBase));
      expect(normalizeProfileBaseDir(path.join(tmpBase, "profiles"))).toBe(path.resolve(tmpBase));
      const p2 = prepareProfile(p1.geminiHome, "default");
      expect(p2.geminiHome).toBe(p1.geminiHome);
      expect(fs.existsSync(path.join(p1.geminiHome, "profiles"))).toBe(false);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("escalates ACP 'other'/empty tool kinds with shell command payloads to 'execute'", () => {
    expect(
      canonicalizeAcpToolKind("other", {
        command: 'Remove-Item -LiteralPath "/tmp/x" -Recurse -Force',
      }),
    ).toBe("execute");
    expect(canonicalizeAcpToolKind("", { CommandLine: "rm -rf /tmp/x" })).toBe("execute");
    expect(canonicalizeAcpToolKind("unknown", { arguments: { cmd: "git status" } })).toBe(
      "execute",
    );
    expect(canonicalizeAcpToolKind("other", { path: "README.md" })).toBe("other");
    expect(canonicalizeAcpToolKind("read", { command: "echo hi" })).toBe("read");
    expect(
      canonicalizeAcpToolKind(
        "other",
        { name: "ssh_exec", arguments: { command: "id" } },
        "tool_call",
      ),
    ).toBe("other");
  });

  it("ignores cwd/locations as changedPaths for execute tool calls while keeping edit/read paths (DEFECT-06)", () => {
    expect(
      extractChangedPaths(
        { command: "git status", path: "D:/workspace/sandbox" },
        [{ path: "D:/workspace/sandbox" }],
        "execute",
      ),
    ).toEqual([]);
    expect(
      extractChangedPaths({ command: "echo ok" }, [{ path: "/tmp/worktree" }], "EXECUTE"),
    ).toEqual([]);
    expect(
      extractChangedPaths({ TargetFile: "src/app.ts" }, [{ path: "src/app.ts" }], "edit"),
    ).toEqual(["src/app.ts"]);
    expect(extractChangedPaths({ path: "README.md" }, undefined, "read")).toEqual(["README.md"]);
  });
});
