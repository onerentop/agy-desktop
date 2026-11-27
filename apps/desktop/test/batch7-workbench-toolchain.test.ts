import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { PluginManifestSchema } from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  shell: {
    openPath: vi.fn().mockResolvedValue(""),
    openExternal: vi.fn().mockResolvedValue(undefined),
  },
  WebContentsView: class MockWebContentsView {},
}));

import {
  cloneGitRepository,
  deriveRepoFolderName,
  sanitizeCloneFolderName,
  validateGitCloneUrl,
} from "../electron/main/gitClone.ts";
import {
  buildShortcutAppId,
  buildWorkspaceLaunchArgs,
  LocalAppsService,
  parseShortcutDisplayName,
} from "../electron/main/localApps.ts";
import { listPluginCatalog, materializeCatalogPlugin } from "../electron/main/pluginCatalog.ts";
import {
  isAllowedPreviewNavigation,
  isWithinRoot,
  resolveWorkspaceHtmlFile,
  sanitizePreviewUrl,
} from "../electron/main/previewView.ts";
import {
  createZipBuffer,
  extractZipSafely,
  parseZipEntries,
  validateSafeZipEntryPath,
} from "../electron/main/zipInstall.ts";

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Batch 7 — Git URL clone validation & local bare repo integration (B7-GIT-1)", () => {
  it("accepts valid HTTPS and SSH/SCP repository URLs and derives folder names", () => {
    const https = validateGitCloneUrl("https://github.com/org/awesome-repo.git");
    expect(https.ok).toBe(true);
    if (https.ok) {
      expect(https.suggestedFolderName).toBe("awesome-repo");
    }

    const scp = validateGitCloneUrl("git@github.com:team/sub-project.git");
    expect(scp.ok).toBe(true);
    if (scp.ok) {
      expect(scp.suggestedFolderName).toBe("sub-project");
    }

    const ssh = validateGitCloneUrl("ssh://git@gitlab.example.com/group/service");
    expect(ssh.ok).toBe(true);
    if (ssh.ok) {
      expect(ssh.suggestedFolderName).toBe("service");
    }

    expect(deriveRepoFolderName("https://github.com/org/my.app.git/")).toBe("my.app");
    expect(sanitizeCloneFolderName("  my:repo/name  ")).toBe("my-repo-name");
  });

  it("rejects git flag injection, file:// URLs, whitespace, and malformed schemes", () => {
    expect(validateGitCloneUrl("--upload-pack=calc.exe").ok).toBe(false);
    expect(validateGitCloneUrl("-u/bin/sh").ok).toBe(false);
    expect(validateGitCloneUrl("file:///etc/passwd").ok).toBe(false);
    expect(validateGitCloneUrl("https://github.com/org/repo --depth=1").ok).toBe(false);
    expect(validateGitCloneUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateGitCloneUrl("").ok).toBe(false);
  });

  it("clones a real local bare Git repository and rejects conflicting target directories", async () => {
    const base = mkTempDir("agy-git-clone-");
    const bareRepo = path.join(base, "sample-repo.git");
    const parentDir = path.join(base, "workspaces");
    fs.mkdirSync(parentDir, { recursive: true });

    execFileSync("git", ["init", "--bare", bareRepo], { stdio: "pipe" });

    const cloned = await cloneGitRepository({
      url: bareRepo,
      parentDir,
      folderName: "sample-checkout",
      allowLocalPathForTest: true,
    });

    expect(cloned.folderName).toBe("sample-checkout");
    expect(fs.existsSync(path.join(cloned.targetDir, ".git"))).toBe(true);

    // Second clone into same folder must fail cleanly without wiping existing directory
    await expect(
      cloneGitRepository({
        url: bareRepo,
        parentDir,
        folderName: "sample-checkout",
        allowLocalPathForTest: true,
      }),
    ).rejects.toThrow(/already exists/i);
    expect(fs.existsSync(path.join(cloned.targetDir, ".git"))).toBe(true);
  });
});

describe("Batch 7 — Local installed apps probe & strict whitelist contract (B7-APP-1)", () => {
  it("lists detected apps without leaking execPath and enforces whitelist on appId", () => {
    const service = new LocalAppsService({
      customProbe: () => [
        {
          id: "vscode",
          name: "Visual Studio Code",
          category: "ide",
          supportsWorkspace: true,
          execPath: "/usr/bin/code",
          launchKind: "executable",
          workspaceArgMode: "positional",
        },
        {
          id: "wt",
          name: "Windows Terminal",
          category: "terminal",
          supportsWorkspace: true,
          execPath: "C:\\Windows\\System32\\wt.exe",
          launchKind: "executable",
          workspaceArgMode: "wt-dir",
        },
      ],
    });

    const listed = service.listApps();
    expect(listed).toHaveLength(2);
    expect(listed[0]).toEqual({
      id: "vscode",
      name: "Visual Studio Code",
      category: "ide",
      supportsWorkspace: true,
    });
    expect("execPath" in (listed[0] as unknown as Record<string, unknown>)).toBe(false);

    expect(service.resolveWhitelistedApp("vscode").execPath).toBe("/usr/bin/code");
    expect(() => service.resolveWhitelistedApp("C:\\Windows\\System32\\cmd.exe")).toThrow(
      /whitelist/i,
    );
    expect(() => service.resolveWhitelistedApp("unknown-app")).toThrow(/whitelist/i);

    expect(parseShortcutDisplayName("Visual Studio Code.lnk")).toBe("Visual Studio Code");
    expect(buildShortcutAppId("Visual Studio Code")).toBe("shortcut:visual-studio-code");
    const wechatId = buildShortcutAppId(parseShortcutDisplayName("微信.lnk"));
    const meetingId = buildShortcutAppId(parseShortcutDisplayName("腾讯会议.lnk"));
    expect(wechatId).toMatch(/^shortcut:u-[0-9a-f]{10}$/);
    expect(meetingId).toMatch(/^shortcut:u-[0-9a-f]{10}$/);
    expect(wechatId).not.toBe(meetingId);
    expect(buildShortcutAppId("微信")).toBe(wechatId);
    expect(buildWorkspaceLaunchArgs("wt-dir", "D:\\repo")).toEqual(["-d", "D:\\repo"]);
    expect(buildWorkspaceLaunchArgs("git-bash-dir", "D:\\repo")).toEqual(["--cd=D:\\repo"]);
  });
});

describe("Batch 7 — Embedded browser URL sanitization & local HTML workspace jail (B7-BRW-1)", () => {
  it("sanitizes preview URLs and blocks non-http schemes", () => {
    expect(sanitizePreviewUrl("localhost:5173")).toBe("http://localhost:5173/");
    expect(sanitizePreviewUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizePreviewUrl("javascript:alert(1)")).toBe("about:blank");
    expect(sanitizePreviewUrl("file:///C:/Windows/win.ini")).toBe("about:blank");
    expect(sanitizePreviewUrl("data:text/html,<h1>x</h1>")).toBe("about:blank");
  });

  it("allows workspace .html files and rejects traversal or non-HTML files", () => {
    const root = mkTempDir("agy-html-jail-");
    const workspace = path.join(root, "workspace");
    fs.mkdirSync(path.join(workspace, "public"), { recursive: true });
    const indexHtml = path.join(workspace, "public", "index.html");
    const appTs = path.join(workspace, "public", "app.ts");
    const outsideHtml = path.join(root, "outside.html");

    fs.writeFileSync(indexHtml, "<h1>Hello</h1>", "utf8");
    fs.writeFileSync(appTs, "export const x = 1;", "utf8");
    fs.writeFileSync(outsideHtml, "<h1>Secret</h1>", "utf8");

    expect(isWithinRoot(workspace, indexHtml)).toBe(true);
    expect(isWithinRoot(workspace, outsideHtml)).toBe(false);

    const resolved = resolveWorkspaceHtmlFile(workspace, "public/index.html");
    expect(path.basename(resolved)).toBe("index.html");

    expect(() => resolveWorkspaceHtmlFile(workspace, "../outside.html")).toThrow(
      /escapes the workspace root/i,
    );
    expect(() => resolveWorkspaceHtmlFile(workspace, outsideHtml)).toThrow(
      /escapes the workspace root/i,
    );
    expect(() => resolveWorkspaceHtmlFile(workspace, "public/app.ts")).toThrow(
      /Only \.html and \.htm/i,
    );

    // Embedded browser will-navigate guard (isAllowedPreviewNavigation)
    expect(isAllowedPreviewNavigation("https://example.com/docs", null)).toBe(true);
    expect(isAllowedPreviewNavigation("http://localhost:5173/", null)).toBe(true);
    expect(isAllowedPreviewNavigation("about:blank", null)).toBe(true);
    expect(isAllowedPreviewNavigation("javascript:alert(1)", workspace)).toBe(false);
    expect(isAllowedPreviewNavigation("data:text/html,<h1>x</h1>", workspace)).toBe(false);
    expect(isAllowedPreviewNavigation(pathToFileURL(indexHtml).href, null)).toBe(false);
    expect(isAllowedPreviewNavigation(pathToFileURL(indexHtml).href, workspace)).toBe(true);
    expect(isAllowedPreviewNavigation(pathToFileURL(outsideHtml).href, workspace)).toBe(false);
  });
});

describe("Batch 7 — Plugin ZIP archive Zip-Slip guard & built-in Catalog (B7-PLUG-1)", () => {
  it("extracts valid .zip plugin archives and flattens a single wrapper folder", () => {
    const dir = mkTempDir("agy-zip-ok-");
    const zipPath = path.join(dir, "sample.piplug");
    const destDir = path.join(dir, "extracted");

    const manifestJson = JSON.stringify({
      id: "demo-zip-plugin",
      name: "Demo Zip Plugin",
      version: "1.0.0",
      description: "Test zip plugin",
      permissions: ["ui.workPanel"],
      contributes: {
        workPanelViews: [{ id: "panel", title: "Panel", htmlFile: "view.html" }],
      },
    });

    const buf = createZipBuffer([
      { name: "demo-zip-plugin/manifest.json", content: manifestJson },
      { name: "demo-zip-plugin/view.html", content: "<html><body>OK</body></html>" },
    ]);
    fs.writeFileSync(zipPath, buf);

    const extractedFiles = extractZipSafely(zipPath, destDir);
    expect(extractedFiles).toContain("manifest.json");
    expect(extractedFiles).toContain("view.html");
    expect(fs.existsSync(path.join(destDir, "manifest.json"))).toBe(true);
    expect(fs.readFileSync(path.join(destDir, "view.html"), "utf8")).toContain("OK");
  });

  it("blocks Zip-Slip traversal and absolute paths inside archives", () => {
    expect(() => validateSafeZipEntryPath("../evil.txt")).toThrow(/Zip-Slip/i);
    expect(() => validateSafeZipEntryPath("nested/../../escape.js")).toThrow(/Zip-Slip/i);
    expect(() => validateSafeZipEntryPath("/etc/passwd")).toThrow(/Zip-Slip/i);
    expect(() => validateSafeZipEntryPath("C:\\Windows\\evil.dll")).toThrow(/Zip-Slip/i);

    const dir = mkTempDir("agy-zip-slip-");
    const evilZip = path.join(dir, "evil.zip");
    const destDir = path.join(dir, "out");
    fs.writeFileSync(
      evilZip,
      createZipBuffer([
        { name: "manifest.json", content: "{}" },
        { name: "../../pwned.txt", content: "malicious" },
      ]),
    );

    expect(() => extractZipSafely(evilZip, destDir)).toThrow(/Zip-Slip/i);
    expect(fs.existsSync(path.join(dir, "pwned.txt"))).toBe(false);
  });

  it("enforces real post-decompression size limits even when ZIP headers spoof uncompressedSize=0", () => {
    expect(() => parseZipEntries(Buffer.from("tiny"))).toThrow(/smaller than minimum ZIP size/i);

    // Construct a method-8 DEFLATE ZIP whose headers lie about uncompressedSize = 0
    const buildSpoofedDeflateZip = (files: Array<{ name: string; content: Buffer }>): Buffer => {
      const locals: Buffer[] = [];
      const centrals: Buffer[] = [];
      let offset = 0;
      for (const f of files) {
        const nameBuf = Buffer.from(f.name, "utf8");
        const compressed = zlib.deflateRawSync(f.content);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(8, 8); // DEFLATE
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(0, 22); // spoofed uncompressedSize = 0!
        local.writeUInt16LE(nameBuf.length, 26);
        locals.push(local, nameBuf, compressed);

        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(8, 10); // DEFLATE
        cd.writeUInt32LE(compressed.length, 20);
        cd.writeUInt32LE(0, 24); // spoofed uncompressedSize = 0!
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        centrals.push(cd, nameBuf);
        offset += local.length + nameBuf.length + compressed.length;
      }
      const cdBuf = Buffer.concat(centrals);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(files.length, 8);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, cdBuf, eocd]);
    };

    const spoofedZip = buildSpoofedDeflateZip([
      { name: "a.txt", content: Buffer.alloc(500, 0x41) },
      { name: "b.txt", content: Buffer.alloc(500, 0x42) },
    ]);

    // Total real decompressed bytes = 1000 > maxTotalBytes 800, must be blocked despite spoofed 0 header
    expect(() =>
      parseZipEntries(spoofedZip, { maxSingleFileBytes: 600, maxTotalBytes: 800 }),
    ).toThrow(/exceeds.*size limit/i);

    // Single file 500 > maxSingleFileBytes 400 must also be blocked
    expect(() =>
      parseZipEntries(spoofedZip, { maxSingleFileBytes: 400, maxTotalBytes: 2000 }),
    ).toThrow(/exceeds.*size limit/i);
  });

  it("materializes all 4 built-in offline catalog templates with valid manifests", () => {
    const catalog = listPluginCatalog();
    expect(catalog.length).toBeGreaterThanOrEqual(4);

    const pluginsDir = mkTempDir("agy-catalog-");
    for (const entry of catalog) {
      const { pluginDir, manifest } = materializeCatalogPlugin(entry.id, pluginsDir);
      const parsed = PluginManifestSchema.safeParse(manifest);
      expect(parsed.success).toBe(true);
      expect(fs.existsSync(path.join(pluginDir, "manifest.json"))).toBe(true);
    }
  });
});
