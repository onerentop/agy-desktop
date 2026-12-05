import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { safeStorage } from "../src/electronCompat.ts";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(currentDir, "..");
const headlessEntry = path.resolve(serverDir, "dist", "index.mjs");

function waitForReadyBanner(
  child: ChildProcess,
  timeoutMs = 20_000,
): Promise<{ port: number; pairingCode: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new Error(
          `Timed out waiting for headless server startup banner.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
        ),
      );
    }, timeoutMs);

    const tryResolve = () => {
      if (settled) return;
      const urlMatch = /Local URL:\s+http:\/\/127\.0\.0\.1:(\d+)/.exec(stdout);
      const codeMatch = /Pairing Code:\s+(\d{6})/.exec(stdout);
      if (urlMatch?.[1] && codeMatch?.[1]) {
        settled = true;
        clearTimeout(timer);
        resolve({
          port: Number.parseInt(urlMatch[1], 10),
          pairingCode: codeMatch[1],
          stdout,
        });
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      tryResolve();
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.once("exit", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          `Headless server exited prematurely (code=${String(code)}, signal=${String(signal)}).\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
        ),
      );
    });
  });
}

function stopChildGracefully(
  child: ChildProcess,
  timeoutMs = 15_000,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      reject(new Error("Timed out waiting for headless server to exit gracefully"));
    }, timeoutMs);

    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });

    if (process.platform === "win32" && child.connected) {
      // On Windows, child.kill("SIGTERM") terminates immediately without invoking signal handlers.
      // Send the graceful IPC shutdown message supported by headlessServer.ts.
      child.send({ type: "shutdown" });
    } else {
      child.kill("SIGTERM");
    }
  });
}

describe("headless server CLI (pure Node 22)", () => {
  let tmpRoot = "";
  let dataDir = "";
  let fakeMobileDist = "";

  beforeAll(() => {
    if (!fs.existsSync(headlessEntry)) {
      const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
      execFileSync(pnpmCmd, ["run", "build"], {
        cwd: serverDir,
        stdio: "pipe",
        shell: process.platform === "win32",
      });
    }
    expect(fs.existsSync(headlessEntry)).toBe(true);

    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-headless-test-"));
    dataDir = path.join(tmpRoot, "data");
    fakeMobileDist = path.join(tmpRoot, "mobile-dist");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(fakeMobileDist, { recursive: true });
    fs.writeFileSync(
      path.join(fakeMobileDist, "index.html"),
      "<!doctype html><html><head><title>AGY Mobile Dist Test</title></head><body><div id='app'>HEADLESS_MOBILE_DIST_OK</div></body></html>",
      "utf8",
    );
  }, 30_000);

  afterAll(() => {
    if (tmpRoot && fs.existsSync(tmpRoot)) {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup on Windows
      }
    }
  });

  it("encrypts and decrypts secrets via AES-256-GCM master key in electronCompat", async () => {
    const prevEnv = process.env.AGY_HEADLESS_DATA_DIR;
    const cryptoDir = path.join(tmpRoot, "crypto-check");
    process.env.AGY_HEADLESS_DATA_DIR = cryptoDir;
    try {
      expect(safeStorage.isEncryptionAvailable()).toBe(true);
      expect(await safeStorage.isAsyncEncryptionAvailable()).toBe(true);

      const secretValue = "sk-test-headless-secret-value-42";
      const encrypted = await safeStorage.encryptStringAsync(secretValue);
      expect(encrypted.toString("utf8")).not.toContain(secretValue);
      expect(fs.existsSync(path.join(cryptoDir, ".headless-master.key"))).toBe(true);

      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      expect(decrypted.result).toBe(secretValue);
      expect(safeStorage.decryptString(encrypted)).toBe(secretValue);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.AGY_HEADLESS_DATA_DIR;
      } else {
        process.env.AGY_HEADLESS_DATA_DIR = prevEnv;
      }
    }
  });

  it("spawns standalone Node process, serves health/mobile-dist, pairs and lists projects, and exits cleanly", async () => {
    const child = spawn(
      process.execPath,
      [
        headlessEntry,
        "--port",
        "0",
        "--host",
        "127.0.0.1",
        "--data-dir",
        dataDir,
        "--mobile-dist",
        fakeMobileDist,
      ],
      {
        cwd: serverDir,
        stdio: ["pipe", "pipe", "pipe", "ipc"],
        windowsHide: true,
        env: {
          ...process.env,
          NO_PROXY: "127.0.0.1,localhost",
          HTTP_PROXY: "",
          HTTPS_PROXY: "",
          http_proxy: "",
          https_proxy: "",
        },
      },
    );

    try {
      const { port, pairingCode } = await waitForReadyBanner(child);
      expect(port).toBeGreaterThan(0);
      expect(pairingCode).toMatch(/^\d{6}$/);

      const baseUrl = `http://127.0.0.1:${port}`;

      // 1. Verify GET /api/health returns 200
      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as {
        ok: boolean;
        mode: string;
        port: number;
        mobileWebHosted: boolean;
      };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.mode).toBe("headless");
      expect(healthJson.port).toBe(port);
      expect(healthJson.mobileWebHosted).toBe(true);

      // 2. Verify GET / serves hosted mobile-dist HTML
      const rootRes = await fetch(`${baseUrl}/`);
      expect(rootRes.status).toBe(200);
      const rootHtml = await rootRes.text();
      expect(rootHtml).toContain("HEADLESS_MOBILE_DIST_OK");

      // 3. Verify GET /app/ also serves hosted mobile-dist HTML
      const appRes = await fetch(`${baseUrl}/app/`);
      expect(appRes.status).toBe(200);
      const appHtml = await appRes.text();
      expect(appHtml).toContain("HEADLESS_MOBILE_DIST_OK");

      // 4. Pair with 6-digit pairing code via POST /api/pair
      const pairRes = await fetch(`${baseUrl}/api/pair`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: baseUrl,
        },
        body: JSON.stringify({
          code: pairingCode,
          label: "Headless Integration Test",
        }),
      });
      expect(pairRes.status).toBe(200);
      const pairJson = (await pairRes.json()) as {
        ok?: boolean;
        token?: string;
        deviceId?: string;
      };
      expect(pairJson.token).toBeTruthy();

      // 5. Call authenticated GET /api/projects
      const projectsRes = await fetch(`${baseUrl}/api/projects`, {
        headers: {
          Authorization: `Bearer ${pairJson.token ?? ""}`,
        },
      });
      expect(projectsRes.status).toBe(200);
      const projectsJson = (await projectsRes.json()) as unknown;
      expect(Array.isArray(projectsJson)).toBe(true);

      // 5.5 Verify unified Control-Plane POST /api/rpc on standalone headless server
      const rpcHeaders = {
        "Content-Type": "application/json",
        "X-AGY-Remote": "1",
        Authorization: `Bearer ${pairJson.token ?? ""}`,
      };
      const rpcPingRes = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify({ method: "host:ping", args: [] }),
      });
      expect(rpcPingRes.status).toBe(200);
      const rpcPingJson = (await rpcPingRes.json()) as {
        ok: boolean;
        result?: { ok?: boolean };
      };
      expect(rpcPingJson.ok).toBe(true);
      expect(rpcPingJson.result?.ok).toBe(true);

      const rpcConfigRes = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify({ method: "config:get", args: [] }),
      });
      expect(rpcConfigRes.status).toBe(200);
      const rpcConfigJson = (await rpcConfigRes.json()) as {
        ok: boolean;
        result?: Record<string, unknown>;
      };
      expect(rpcConfigJson.ok).toBe(true);
      expect(rpcConfigJson.result).toBeTypeOf("object");

      const rpcSkillsRes = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify({ method: "skills:list", args: [] }),
      });
      expect(rpcSkillsRes.status).toBe(200);
      const rpcSkillsJson = (await rpcSkillsRes.json()) as {
        ok: boolean;
        result?: unknown;
      };
      expect(rpcSkillsJson.ok).toBe(true);
      expect(Array.isArray(rpcSkillsJson.result)).toBe(true);

      const rpcDesktopOnlyRes = await fetch(`${baseUrl}/api/rpc`, {
        method: "POST",
        headers: rpcHeaders,
        body: JSON.stringify({ method: "projects:pickAndOpen", args: [] }),
      });
      expect(rpcDesktopOnlyRes.status).toBe(403);
      const rpcDesktopOnlyJson = (await rpcDesktopOnlyRes.json()) as {
        ok: boolean;
        error?: { code?: string };
      };
      expect(rpcDesktopOnlyJson.ok).toBe(false);
      expect(rpcDesktopOnlyJson.error?.code).toBe("DESKTOP_ONLY_METHOD");

      // 6. Stop gracefully and verify exit code 0 with no lingering listener
      const exitResult = await stopChildGracefully(child);
      expect(exitResult.code).toBe(0);
      expect(child.exitCode).toBe(0);

      let reachableAfterExit = true;
      try {
        await fetch(`${baseUrl}/api/health`);
      } catch {
        reachableAfterExit = false;
      }
      expect(reachableAfterExit).toBe(false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    }
  }, 35_000);
});
