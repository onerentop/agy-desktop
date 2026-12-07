import fs from "node:fs";
import path from "node:path";
import type { AppUpdateStatus } from "@agy-desktop/shared";
import { app, shell } from "electron";

const DEFAULT_RELEASE_API_URL =
  "https://api.github.com/repos/onerentop/agy-desktop/releases/latest";
const MAX_REDIRECTS = 5;

const ALLOWED_DOWNLOAD_HOSTS = new Set<string>([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

interface GitHubReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
}

interface GitHubLatestReleaseResponse {
  tag_name?: unknown;
  html_url?: unknown;
  body?: unknown;
  published_at?: unknown;
  assets?: unknown;
}

export interface DesktopAutoUpdateServiceOptions {
  currentVersion?: string;
  platform?: NodeJS.Platform;
  releaseApiUrl?: string;
  tempDir?: string;
  fetchFn?: typeof fetch;
  openPath?: (filePath: string) => Promise<string>;
  openExternal?: (url: string) => Promise<void>;
  onStatusChanged?: (status: AppUpdateStatus) => void;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const [corePart, prePart] = cleaned.split("-", 2);
  if (!corePart) return null;
  const parts = corePart.split(".");
  if (parts.length < 1 || parts.length > 3) return null;
  const major = Number.parseInt(parts[0] ?? "", 10);
  const minor = parts[1] !== undefined ? Number.parseInt(parts[1], 10) : 0;
  const patch = parts[2] !== undefined ? Number.parseInt(parts[2], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  if (major < 0 || minor < 0 || patch < 0) return null;
  const prerelease = prePart
    ? (prePart
        .split("+")[0]
        ?.split(".")
        .filter((s) => s.length > 0) ?? [])
    : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compares two semantic version strings (with optional leading `v`).
 * Returns > 0 if `a > b`, < 0 if `a < b`, or 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return a.localeCompare(b);
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;

  // A release without prerelease tags has higher precedence than one with prerelease tags.
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const segA = pa.prerelease[i];
    const segB = pb.prerelease[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;
    const numA = /^\d+$/.test(segA) ? Number.parseInt(segA, 10) : null;
    const numB = /^\d+$/.test(segB) ? Number.parseInt(segB, 10) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA - numB;
    } else if (numA !== null) {
      return -1;
    } else if (numB !== null) {
      return 1;
    } else {
      const cmp = segA.localeCompare(segB);
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

/**
 * Strictly validates that an update download URL points to HTTPS on GitHub's official asset domains.
 */
export function isAllowedUpdateDownloadUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const hostname = parsed.hostname.toLowerCase();
    return ALLOWED_DOWNLOAD_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

function matchPlatformAsset(
  assets: GitHubReleaseAsset[],
  platform: NodeJS.Platform,
): { name: string; downloadUrl: string } | null {
  const candidates: Array<{ name: string; downloadUrl: string }> = [];
  for (const item of assets) {
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const downloadUrl =
      typeof item.browser_download_url === "string" ? item.browser_download_url.trim() : "";
    if (!name || !downloadUrl) continue;
    if (!isAllowedUpdateDownloadUrl(downloadUrl)) continue;
    candidates.push({ name, downloadUrl });
  }

  const pickBySuffix = (suffixes: string[]): { name: string; downloadUrl: string } | null => {
    for (const suffix of suffixes) {
      const lowerSuffix = suffix.toLowerCase();
      const found = candidates.find((c) => c.name.toLowerCase().endsWith(lowerSuffix));
      if (found) return found;
    }
    return null;
  };

  if (platform === "win32") return pickBySuffix([".exe"]);
  if (platform === "darwin") return pickBySuffix([".dmg"]);
  if (platform === "linux") return pickBySuffix([".appimage"]);
  return null;
}

function sanitizeAssetFileName(rawName: string): string {
  const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base && base !== "." && base !== ".." ? base : `agy-update-${Date.now()}`;
}

export class DesktopAutoUpdateService {
  private readonly platform: NodeJS.Platform;
  private readonly releaseApiUrl: string;
  private readonly tempDirOverride?: string;
  private readonly fetchFn: typeof fetch;
  private readonly openPathFn: (filePath: string) => Promise<string>;
  private readonly openExternalFn: (url: string) => Promise<void>;
  private readonly onStatusChanged?: (status: AppUpdateStatus) => void;
  private status: AppUpdateStatus;

  constructor(options?: DesktopAutoUpdateServiceOptions) {
    const currentVersion = options?.currentVersion ?? app.getVersion();
    this.platform = options?.platform ?? process.platform;
    this.releaseApiUrl = options?.releaseApiUrl ?? DEFAULT_RELEASE_API_URL;
    this.tempDirOverride = options?.tempDir;
    this.fetchFn = options?.fetchFn ?? globalThis.fetch;
    this.openPathFn = options?.openPath ?? ((filePath) => shell.openPath(filePath));
    this.openExternalFn = options?.openExternal ?? ((url) => shell.openExternal(url));
    this.onStatusChanged = options?.onStatusChanged;

    this.status = {
      state: "idle",
      currentVersion,
      latestVersion: null,
      releaseUrl: null,
      assetName: null,
      assetDownloadUrl: null,
      releaseNotes: null,
      publishedAt: null,
      downloadProgress: null,
      downloadedFilePath: null,
      checkedAt: null,
      error: null,
    };
  }

  getStatus(): AppUpdateStatus {
    return { ...this.status };
  }

  private updateStatus(patch: Partial<AppUpdateStatus>): AppUpdateStatus {
    this.status = { ...this.status, ...patch };
    this.onStatusChanged?.(this.getStatus());
    return this.getStatus();
  }

  async checkNow(): Promise<AppUpdateStatus> {
    this.updateStatus({ state: "checking", error: null });

    try {
      const response = await this.fetchFn(this.releaseApiUrl, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `agy-desktop/${this.status.currentVersion}`,
        },
      });
      if (!response.ok) {
        throw new Error(`GitHub Releases API returned HTTP ${response.status}`);
      }

      const data = (await response.json()) as GitHubLatestReleaseResponse;
      const rawTag = typeof data.tag_name === "string" ? data.tag_name.trim() : "";
      if (!rawTag) {
        throw new Error("GitHub release payload is missing tag_name");
      }
      const latestVersion = rawTag.replace(/^v/i, "");
      const rawReleaseUrl = typeof data.html_url === "string" ? data.html_url.trim() : null;
      const releaseUrl =
        rawReleaseUrl && isAllowedUpdateDownloadUrl(rawReleaseUrl) ? rawReleaseUrl : null;
      const releaseNotes = typeof data.body === "string" ? data.body : null;
      const publishedAt = typeof data.published_at === "string" ? data.published_at : null;
      const assets = Array.isArray(data.assets) ? (data.assets as GitHubReleaseAsset[]) : [];
      const matched = matchPlatformAsset(assets, this.platform);

      const hasUpdate = compareSemver(latestVersion, this.status.currentVersion) > 0;
      return this.updateStatus({
        state: hasUpdate ? "available" : "up-to-date",
        latestVersion,
        releaseUrl,
        assetName: matched?.name ?? null,
        assetDownloadUrl: matched?.downloadUrl ?? null,
        releaseNotes,
        publishedAt,
        downloadProgress: null,
        checkedAt: Date.now(),
        error: null,
      });
    } catch (err) {
      return this.updateStatus({
        state: "error",
        checkedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async fetchFollowingAllowedRedirects(initialUrl: string): Promise<Response> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!isAllowedUpdateDownloadUrl(currentUrl)) {
        throw new Error(
          `Blocked update download URL outside allowed GitHub domains: ${currentUrl}`,
        );
      }
      const res = await this.fetchFn(currentUrl, {
        redirect: "manual",
        headers: {
          "User-Agent": `agy-desktop/${this.status.currentVersion}`,
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new Error(`Redirect response (${res.status}) missing Location header`);
        }
        const resolved = new URL(location, currentUrl).toString();
        if (!isAllowedUpdateDownloadUrl(resolved)) {
          throw new Error(`Blocked open redirect to untrusted domain: ${resolved}`);
        }
        currentUrl = resolved;
        continue;
      }
      if (!res.ok) {
        throw new Error(`Update asset download failed with HTTP ${res.status}`);
      }
      return res;
    }
    throw new Error("Too many redirects while downloading update asset");
  }

  async downloadAndInstall(): Promise<AppUpdateStatus> {
    if (this.status.state === "idle" || this.status.state === "error") {
      await this.checkNow();
    }

    if (
      this.status.state === "downloaded" &&
      this.status.downloadedFilePath &&
      fs.existsSync(this.status.downloadedFilePath)
    ) {
      const openErr = await this.openPathFn(this.status.downloadedFilePath);
      if (openErr) {
        return this.updateStatus({ state: "error", error: openErr });
      }
      return this.getStatus();
    }

    const downloadUrl = this.status.assetDownloadUrl;
    if (!downloadUrl) {
      const releaseUrl = this.status.releaseUrl;
      if (releaseUrl && isAllowedUpdateDownloadUrl(releaseUrl)) {
        await this.openExternalFn(releaseUrl);
        return this.getStatus();
      }
      return this.updateStatus({
        state: "error",
        error: "No matching installer asset or release page URL is available for this platform",
      });
    }

    if (!isAllowedUpdateDownloadUrl(downloadUrl)) {
      return this.updateStatus({
        state: "error",
        error: "Refused to download update from untrusted domain",
      });
    }

    this.updateStatus({
      state: "downloading",
      downloadProgress: 0,
      error: null,
    });

    const baseTempDir = this.tempDirOverride ?? app.getPath("temp");
    const updatesDir = path.join(baseTempDir, "agy-updates");
    const safeName = sanitizeAssetFileName(
      this.status.assetName ?? `agy-desktop-${this.status.latestVersion ?? "latest"}`,
    );
    const destPath = path.join(updatesDir, safeName);
    const tmpPath = `${destPath}.${process.pid}.part`;

    try {
      fs.mkdirSync(updatesDir, { recursive: true });
      const response = await this.fetchFollowingAllowedRedirects(downloadUrl);
      const contentLengthHeader = response.headers.get("content-length");
      const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;

      const writeStream = fs.createWriteStream(tmpPath);
      let downloadedBytes = 0;
      let lastReportedPct = 0;

      try {
        if (response.body) {
          const reader = response.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            await new Promise<void>((resolve, reject) => {
              writeStream.write(value, (err) => (err ? reject(err) : resolve()));
            });
            downloadedBytes += value.byteLength;
            if (totalBytes > 0) {
              const pct = Math.min(99, Math.floor((downloadedBytes / totalBytes) * 100));
              if (pct > lastReportedPct) {
                lastReportedPct = pct;
                this.updateStatus({ downloadProgress: pct });
              }
            }
          }
        } else {
          const buf = Buffer.from(await response.arrayBuffer());
          await new Promise<void>((resolve, reject) => {
            writeStream.write(buf, (err) => (err ? reject(err) : resolve()));
          });
        }
        await new Promise<void>((resolve, reject) => {
          writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      } catch (streamErr) {
        writeStream.destroy();
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
        throw streamErr;
      }

      fs.renameSync(tmpPath, destPath);
      this.updateStatus({
        state: "downloaded",
        downloadProgress: 100,
        downloadedFilePath: destPath,
        error: null,
      });

      const openErr = await this.openPathFn(destPath);
      if (openErr) {
        return this.updateStatus({
          state: "error",
          error: `Downloaded update but failed to launch installer: ${openErr}`,
        });
      }
      return this.getStatus();
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup failure
      }
      return this.updateStatus({
        state: "error",
        downloadProgress: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
