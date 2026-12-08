import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IpcHandlerContext } from "../src/ipc/context.ts";
import {
  assertExistingLocalDirectory,
  registerProjectHandlers,
} from "../src/ipc/projectHandlers.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows handle cleanup timing
    }
  }
});

describe("assertExistingLocalDirectory & project IPC path validation", () => {
  it("accepts an existing directory and normalizes its path", () => {
    const dir = makeTempDir("agy-proj-valid-");
    const resolved = assertExistingLocalDirectory(`  ${dir}  `);
    expect(resolved).toBe(path.resolve(dir));
  });

  it("rejects empty, relative, UNC, missing, and regular-file paths with statusCode 400", () => {
    const dir = makeTempDir("agy-proj-invalid-");
    const filePath = path.join(dir, "readme.txt");
    fs.writeFileSync(filePath, "hello", "utf8");
    const missingDir = path.join(dir, "does-not-exist-subdir");

    const invalidCases: Array<[string, RegExp]> = [
      ["", /required/i],
      ["   ", /required/i],
      ["relative/path", /absolute/i],
      ["\\\\server\\share\\repo", /UNC/i],
      ["//server/share/repo", /UNC/i],
      [missingDir, /does not exist/i],
      [filePath, /not a directory/i],
    ];

    for (const [candidate, pattern] of invalidCases) {
      let caught: (Error & { statusCode?: number }) | null = null;
      try {
        assertExistingLocalDirectory(candidate);
      } catch (err) {
        caught = err as Error & { statusCode?: number };
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught?.statusCode).toBe(400);
      expect(caught?.message).toMatch(pattern);
    }
  });

  it("blocks projects:openPath and projects:addRoot before calling host-core when directory is invalid", async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const hostCall = vi.fn().mockResolvedValue({ id: "proj-1" });
    const invalidateRuntimes = vi.fn().mockResolvedValue(undefined);

    const ctx = {
      handleTrusted: (channel: string, handler: (...args: unknown[]) => unknown) => {
        handlers.set(channel, handler);
      },
      host: { call: hostCall },
      agent: { invalidateRuntimes, listActiveSessionIds: () => [] },
    } as unknown as IpcHandlerContext;

    registerProjectHandlers(ctx);

    const openPathHandler = handlers.get("projects:openPath");
    const addRootHandler = handlers.get("projects:addRoot");
    if (!openPathHandler || !addRootHandler) {
      throw new Error("Expected projects:openPath and projects:addRoot handlers to be registered");
    }

    const dir = makeTempDir("agy-proj-ipc-");
    const missingDir = path.join(dir, "ghost-project");
    const filePath = path.join(dir, "plain.txt");
    fs.writeFileSync(filePath, "data", "utf8");

    expect(() => openPathHandler({}, missingDir, "Ghost")).toThrow(/does not exist/i);
    expect(() => openPathHandler({}, filePath, "NotADir")).toThrow(/not a directory/i);
    await expect(addRootHandler({}, "proj-1", missingDir)).rejects.toThrow(/does not exist/i);
    expect(hostCall).not.toHaveBeenCalled();

    const res = await openPathHandler({}, dir, "Valid");
    expect(res).toEqual({ id: "proj-1" });
    expect(hostCall).toHaveBeenCalledWith("project.openOrCreate", {
      rootPath: path.resolve(dir),
      name: "Valid",
    });

    await addRootHandler({}, "proj-1", dir);
    expect(hostCall).toHaveBeenCalledWith("project.addRoot", {
      projectId: "proj-1",
      path: path.resolve(dir),
    });
    expect(invalidateRuntimes).toHaveBeenCalledTimes(1);
  });
});
