import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { nativeImage } from "electron";

export const APP_DISPLAY_NAME = "AGY Desktop";
export const APP_USER_MODEL_ID = "com.agy.desktop";

const DISK_ICON_FILENAME = "app-icon.png";

function getIconCandidates(): string[] {
  return [
    path.join(__dirname, "../renderer/icon.png"),
    path.resolve(__dirname, "../../../web/public/icon.png"),
    path.resolve(__dirname, "../../build/icon.png"),
    path.resolve(__dirname, "../../build/icon.ico"),
  ];
}

export function loadAppIconImage(): Electron.NativeImage | undefined {
  for (const candidate of getIconCandidates()) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    } catch {
      // try next candidate
    }
  }
  return undefined;
}

/**
 * Materializes the app icon PNG onto a real (non-asar) disk path inside `userDataDir` so
 * Windows Toast notifications (`IconUri` in HKCU AppUserModelId) and `new Notification({ icon })`
 * can always load it reliably in dev, portable, and packaged ASAR builds.
 */
export function ensureDiskAppIcon(userDataDir: string): string | null {
  try {
    const outPath = path.join(userDataDir, DISK_ICON_FILENAME);
    let pngBuf: Buffer | null = null;

    for (const candidate of getIconCandidates()) {
      if (!candidate.toLowerCase().endsWith(".png")) continue;
      try {
        if (fs.existsSync(candidate)) {
          const buf = fs.readFileSync(candidate);
          if (buf.length > 0) {
            pngBuf = buf;
            break;
          }
        }
      } catch {
        // continue
      }
    }

    if (!pngBuf) {
      const img = loadAppIconImage();
      if (img && !img.isEmpty()) {
        pngBuf = img.toPNG();
      }
    }

    if (!pngBuf || pngBuf.length === 0) {
      return fs.existsSync(outPath) ? outPath : null;
    }

    fs.mkdirSync(userDataDir, { recursive: true });
    let shouldWrite = true;
    if (fs.existsSync(outPath)) {
      try {
        const existing = fs.readFileSync(outPath);
        if (existing.equals(pngBuf)) {
          shouldWrite = false;
        }
      } catch {
        shouldWrite = true;
      }
    }
    if (shouldWrite) {
      fs.writeFileSync(outPath, pngBuf);
    }
    return outPath;
  } catch {
    return null;
  }
}

function runRegAdd(args: string[]): Promise<void> {
  return new Promise((resolve) => {
    execFile("reg.exe", args, { windowsHide: true, timeout: 4000 }, () => {
      resolve();
    });
  });
}

/**
 * Registers `HKCU\Software\Classes\AppUserModelId\com.agy.desktop` on Windows so native
 * Toast notifications show "AGY Desktop" and the AGY Desktop icon even when launched from
 * `pnpm dev` or a portable directory without an NSIS Start Menu shortcut.
 */
export async function registerWindowsAppUserModelIdentity(userDataDir: string): Promise<void> {
  if (process.platform !== "win32") return;
  const keyPath = `HKCU\\Software\\Classes\\AppUserModelId\\${APP_USER_MODEL_ID}`;
  const iconPath = ensureDiskAppIcon(userDataDir);

  await runRegAdd([
    "add",
    keyPath,
    "/v",
    "DisplayName",
    "/t",
    "REG_SZ",
    "/d",
    APP_DISPLAY_NAME,
    "/f",
  ]);
  await runRegAdd(["add", keyPath, "/v", "IconBackgroundColor", "/t", "REG_SZ", "/d", "0", "/f"]);
  if (iconPath) {
    await runRegAdd(["add", keyPath, "/v", "IconUri", "/t", "REG_SZ", "/d", iconPath, "/f"]);
  }
}
