import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RustHostClient } from "../electron/main/hostClient.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("RustHostClient <-> agy-desktop-host-core real stdio NDJSON-RPC", () => {
  it("spawns real Rust host-core, persists project/session, evaluates permissions, jails files, and shuts down cleanly", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-e2e-"));
    tempDirs.push(dir);

    const workspaceDir = path.join(dir, "repo");
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, "hello.ts"), "export const ok = true;\n", "utf8");

    const dbPath = path.join(dir, "test.sqlite");
    const client = new RustHostClient({ dbPath });
    client.start();

    try {
      const ping = await client.call("host.ping", {});
      expect(ping.ok).toBe(true);
      expect(ping.protocolVersion).toBe(1);

      const proj = await client.call("project.openOrCreate", { rootPath: workspaceDir });
      expect(proj.name).toBe("repo");

      const sess = await client.call("session.create", {
        projectId: proj.id,
        title: "E2E Session",
        mode: "agent",
        permissionMode: "ask",
      });
      expect(sess.title).toBe("E2E Session");

      const evalRes = await client.call("permission.evaluate", {
        sessionId: sess.id,
        toolKind: "edit",
        toolTitle: "edit_file",
      });
      expect(evalRes.decision).toBe("ask");

      const fileRes = await client.call("files.readText", {
        projectPath: workspaceDir,
        relPath: "hello.ts",
      });
      expect(fileRes.content).toContain("export const ok = true;");

      await expect(
        client.call("files.readText", {
          projectPath: workspaceDir,
          relPath: "../outside.txt",
        }),
      ).rejects.toThrow(/traversal|escape|outside/i);
    } finally {
      await client.stop();
    }
  });
});
