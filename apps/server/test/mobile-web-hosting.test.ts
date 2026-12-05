import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LanWebUiServer } from "../src/lanWebUiServer.ts";
import { REMOTE_SPA_HTML } from "../src/remoteSpa.ts";

function createMinimalDelegate() {
  return {
    listSessions: async () => [],
    getSessionTranscript: async () => ({
      session: null,
      blocks: [],
      pendingPermissions: [],
      pendingAsks: [],
    }),
    sendPrompt: async () => ({ ok: true }),
    cancelSession: async () => ({ ok: true }),
    resolvePermission: async () => ({ ok: true }),
    resolveAsk: async () => ({ ok: true }),
  };
}

/**
 * Raw HTTP request helper that preserves unnormalized `../` paths
 * (unlike `fetch()` which collapses `..` before sending on the wire).
 */
function rawHttpGet(
  port: number,
  rawPath: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method: "GET",
        path: rawPath,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("Mobile Web Dist Priority Hosting & Security Boundaries", () => {
  const activeServers: LanWebUiServer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop();
      await srv?.stop();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function createFixtureDist(): { rootDir: string; distDir: string; secretPath: string } {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mobile-hosting-"));
    tempDirs.push(rootDir);
    const distDir = path.join(rootDir, "dist");
    const assetsDir = path.join(distDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });

    fs.writeFileSync(
      path.join(distDir, "index.html"),
      '<!doctype html><html><head><title>AGY Mobile Dist</title></head><body><div id="mobile-root">MOBILE_DIST_OK</div></body></html>',
      "utf8",
    );
    fs.writeFileSync(
      path.join(assetsDir, "app.abc123.js"),
      'console.log("AGY_MOBILE_BUNDLE_OK");',
      "utf8",
    );
    fs.writeFileSync(
      path.join(assetsDir, "style.abc123.css"),
      "body { color: var(--text-primary); }",
      "utf8",
    );
    const secretPath = path.join(rootDir, "secret.txt");
    fs.writeFileSync(secretPath, "TOP_SECRET_OUTSIDE_DIST", "utf8");

    return { rootDir, distDir, secretPath };
  }

  it("serves mobile/dist at / and /assets/*, falls back unknown SPA routes to index.html, and blocks path traversal", async () => {
    const { distDir, secretPath } = createFixtureDist();

    // Try creating a symlink inside dist pointing outside (may require privileges on Windows)
    const symlinkPath = path.join(distDir, "escape-link.txt");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(secretPath, symlinkPath, "file");
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    const server = new LanWebUiServer({
      ...createMinimalDelegate(),
      mobileWebDistDir: distDir,
      preferMobileWebDist: true,
    });
    activeServers.push(server);
    const status = await server.start(0);
    const port = status.port;

    // 1. Root serves mobile/dist/index.html with security headers
    const rootRes = await rawHttpGet(port, "/");
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers["content-type"]).toContain("text/html");
    expect(rootRes.headers["cache-control"]).toBe("no-store");
    expect(rootRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(rootRes.headers["x-frame-options"]).toBe("DENY");
    expect(rootRes.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(rootRes.body).toContain("MOBILE_DIST_OK");

    // 2. Hashed static assets serve with proper MIME types and immutable cache
    const jsRes = await rawHttpGet(port, "/assets/app.abc123.js");
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers["content-type"]).toContain("application/javascript");
    expect(jsRes.headers["cache-control"]).toContain("immutable");
    expect(jsRes.body).toContain("AGY_MOBILE_BUNDLE_OK");

    const cssRes = await rawHttpGet(port, "/assets/style.abc123.css");
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers["content-type"]).toContain("text/css");

    // 3. Unknown SPA client-side route falls back to index.html
    const spaRouteRes = await rawHttpGet(port, "/sessions/sess-123/chat");
    expect(spaRouteRes.status).toBe(200);
    expect(spaRouteRes.headers["content-type"]).toContain("text/html");
    expect(spaRouteRes.body).toContain("MOBILE_DIST_OK");

    // 4. Missing static asset returns 404 (not index.html)
    const missingAssetRes = await rawHttpGet(port, "/assets/does-not-exist.js");
    expect(missingAssetRes.status).toBe(404);
    expect(missingAssetRes.body).not.toContain("MOBILE_DIST_OK");

    // 5. Path traversal attempts are strictly blocked with 403/404 and never leak external files
    for (const attackPath of [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/../../secret.txt",
      "/assets/%2e%2e/%2e%2e/secret.txt",
      "/..%5csecret.txt",
    ]) {
      const res = await rawHttpGet(port, attackPath);
      expect([403, 404]).toContain(res.status);
      expect(res.body).not.toContain("TOP_SECRET_OUTSIDE_DIST");
    }

    // 6. Symlink escaping distDir is blocked with 403
    if (symlinkCreated) {
      const symlinkRes = await rawHttpGet(port, "/escape-link.txt");
      expect(symlinkRes.status).toBe(403);
      expect(symlinkRes.body).not.toContain("TOP_SECRET_OUTSIDE_DIST");
    }
  });

  it("automatically falls back to modular REMOTE_SPA_HTML when mobileWebDistDir is missing or disabled", async () => {
    // Case A: Non-existent mobileWebDistDir
    const missingDir = path.join(os.tmpdir(), `agy-nonexistent-dist-${Date.now()}`);
    const serverMissing = new LanWebUiServer({
      ...createMinimalDelegate(),
      mobileWebDistDir: missingDir,
      preferMobileWebDist: true,
    });
    activeServers.push(serverMissing);
    const statusMissing = await serverMissing.start(0);

    const resMissing = await rawHttpGet(statusMissing.port, "/");
    expect(resMissing.status).toBe(200);
    expect(resMissing.body).toBe(REMOTE_SPA_HTML);

    // Case B: Explicit preferMobileWebDist: false forces fallback to REMOTE_SPA_HTML
    const serverDefault = new LanWebUiServer({
      ...createMinimalDelegate(),
      preferMobileWebDist: false,
    });
    activeServers.push(serverDefault);
    const statusDefault = await serverDefault.start(0);

    const resDefault = await rawHttpGet(statusDefault.port, "/");
    expect(resDefault.status).toBe(200);
    expect(resDefault.body).toBe(REMOTE_SPA_HTML);
  });

  it("hosts Desktop Web Thin Client under /desktop/ with 302 redirect from /desktop", async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-desktop-hosting-"));
    tempDirs.push(rootDir);
    const desktopDistDir = path.join(rootDir, "renderer");
    const assetsDir = path.join(desktopDistDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(
      path.join(desktopDistDir, "index.html"),
      '<!doctype html><html><head><title>AGY Desktop Thin Client</title></head><body><div id="root">DESKTOP_WEB_OK</div></body></html>',
      "utf8",
    );
    fs.writeFileSync(
      path.join(assetsDir, "main.xyz789.js"),
      'console.log("AGY_DESKTOP_BUNDLE_OK");',
      "utf8",
    );

    const server = new LanWebUiServer({
      ...createMinimalDelegate(),
      preferMobileWebDist: false,
      desktopWebDistDir: desktopDistDir,
    });
    activeServers.push(server);
    const status = await server.start(0);

    const redirectRes = await rawHttpGet(status.port, "/desktop");
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.location).toBe("/desktop/");

    const queryRedirectRes = await rawHttpGet(status.port, "/desktop?session=abc");
    expect(queryRedirectRes.status).toBe(302);
    expect(queryRedirectRes.headers.location).toBe("/desktop/?session=abc");

    const indexRes = await rawHttpGet(status.port, "/desktop/");
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers["content-type"]).toContain("text/html");
    expect(indexRes.body).toContain("DESKTOP_WEB_OK");

    const assetRes = await rawHttpGet(status.port, "/desktop/assets/main.xyz789.js");
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers["content-type"]).toContain("application/javascript");
    expect(assetRes.body).toContain("AGY_DESKTOP_BUNDLE_OK");

    const traversalRes = await rawHttpGet(status.port, "/desktop/%2e%2e/secret.txt");
    expect([403, 404]).toContain(traversalRes.status);
  });

  it("supports direct access to mobile/dist under /app when preferMobileWebDist is false", async () => {
    const { distDir } = createFixtureDist();
    const server = new LanWebUiServer({
      ...createMinimalDelegate(),
      mobileWebDistDir: distDir,
      preferMobileWebDist: false,
    });
    activeServers.push(server);
    const status = await server.start(0);

    // Root stays on REMOTE_SPA_HTML for compatibility
    const rootRes = await rawHttpGet(status.port, "/");
    expect(rootRes.status).toBe(200);
    expect(rootRes.body).toBe(REMOTE_SPA_HTML);

    // /app without trailing slash redirects to /app/ so relative ./assets/* resolves properly
    const appRedirectRes = await rawHttpGet(status.port, "/app");
    expect(appRedirectRes.status).toBe(302);
    expect(appRedirectRes.headers.location).toBe("/app/");

    // /app?foo=1 preserves query string across redirect
    const appQueryRedirectRes = await rawHttpGet(status.port, "/app?foo=1");
    expect(appQueryRedirectRes.status).toBe(302);
    expect(appQueryRedirectRes.headers.location).toBe("/app/?foo=1");

    // /app/ serves mobile/dist index.html directly
    const appRes = await rawHttpGet(status.port, "/app/");
    expect(appRes.status).toBe(200);
    expect(appRes.headers["content-type"]).toContain("text/html");
    expect(appRes.body).toContain("MOBILE_DIST_OK");

    const appJsRes = await rawHttpGet(status.port, "/app/assets/app.abc123.js");
    expect(appJsRes.status).toBe(200);
    expect(appJsRes.headers["content-type"]).toContain("application/javascript");
    expect(appJsRes.body).toContain("AGY_MOBILE_BUNDLE_OK");
  });
});
