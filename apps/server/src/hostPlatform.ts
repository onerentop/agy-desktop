/**
 * Host platform runtime abstraction for `@agy-desktop/server`.
 *
 * Keeps the server package 100% pure Node TypeScript with zero `electron` imports.
 * By default, provides safe headless Node 22 implementations (including AES-256-GCM
 * master-key `safeStorage`, `globalThis.fetch`, and safe no-op GUI stubs).
 *
 * When hosted inside Electron (`apps/desktop`), the desktop main process calls
 * `registerHostPlatformRuntime(...)` on startup to inject real Electron modules.
 * All exported top-level singletons (`app`, `dialog`, `shell`, `clipboard`, etc.)
 * are live proxies that delegate immediately to the currently registered runtime.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ============================================================================
// Pure TypeScript Host Platform Interfaces (Zero Electron Imports)
// ============================================================================

export interface HostWebContentsLike {
  send(channel: string, ...args: unknown[]): void;
  isDestroyed?(): boolean;
  getURL?(): string;
}

export interface HostWindowLike {
  readonly webContents: HostWebContentsLike;
  isDestroyed(): boolean;
  isMinimized?(): boolean;
  isMaximized?(): boolean;
  restore?(): void;
  show?(): void;
  hide?(): void;
  focus?(): void;
  close?(): void;
  destroy?(): void;
}

export interface HostIpcInvokeEvent {
  senderFrame?: { url?: string | null } | null;
  sender?: { getURL?: () => string } | null;
}

export type HostIpcInvokeListener = (
  event: HostIpcInvokeEvent,
  // biome-ignore lint/suspicious/noExplicitAny: IPC handlers declare strongly-typed variadic args
  ...args: any[]
) => unknown;

export interface HostIpcMain {
  handle(channel: string, listener: HostIpcInvokeListener): void;
  handleOnce?(channel: string, listener: HostIpcInvokeListener): void;
  removeHandler(channel: string): void;
  on?(channel: string, listener: (...args: unknown[]) => void): unknown;
  once?(channel: string, listener: (...args: unknown[]) => void): unknown;
  off?(channel: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(channel: string, listener: (...args: unknown[]) => void): unknown;
  removeAllListeners?(channel?: string): unknown;
}

export interface HostDialogFileFilter {
  name: string;
  extensions: string[];
}

export interface HostOpenDialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  filters?: HostDialogFileFilter[];
  properties?: Array<
    | "openFile"
    | "openDirectory"
    | "multiSelections"
    | "showHiddenFiles"
    | "createDirectory"
    | "promptToCreate"
    | "noResolveAliases"
    | "treatPackageAsDirectory"
    | "dontAddToRecent"
  >;
  message?: string;
}

export interface HostSaveDialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  filters?: HostDialogFileFilter[];
  message?: string;
  nameFieldLabel?: string;
  showsTagField?: boolean;
  properties?: Array<
    | "showHiddenFiles"
    | "createDirectory"
    | "treatPackageAsDirectory"
    | "showOverwriteConfirmation"
    | "dontAddToRecent"
  >;
}

export interface HostOpenDialogResult {
  canceled: boolean;
  filePaths: string[];
}

export interface HostSaveDialogResult {
  canceled: boolean;
  filePath?: string;
}

export interface HostMessageBoxResult {
  response: number;
  checkboxChecked: boolean;
}

export interface HostDialog {
  showOpenDialog(
    windowOrOptions: HostWindowLike | HostOpenDialogOptions,
    options?: HostOpenDialogOptions,
  ): Promise<HostOpenDialogResult>;
  showSaveDialog(
    windowOrOptions: HostWindowLike | HostSaveDialogOptions,
    options?: HostSaveDialogOptions,
  ): Promise<HostSaveDialogResult>;
  showMessageBox?(
    windowOrOptions?: HostWindowLike | Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<HostMessageBoxResult>;
  showErrorBox?(title: string, content: string): void;
}

export interface HostShell {
  openExternal(url: string, options?: Record<string, unknown>): Promise<void>;
  openPath(targetPath: string): Promise<string>;
  showItemInFolder(fullPath: string): void;
  trashItem?(fullPath: string): Promise<void>;
  beep?(): void;
}

export interface HostNativeImage {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  toPNG(): Buffer;
  toJPEG(quality: number): Buffer;
  toBitmap(): Buffer;
  toDataURL(): string;
  crop(rect: { x: number; y: number; width: number; height: number }): HostNativeImage;
  resize(options: { width?: number; height?: number; quality?: string }): HostNativeImage;
  setTemplateImage?(option: boolean): void;
}

export interface HostNativeImageFactory {
  createEmpty(): HostNativeImage;
  createFromPath(imagePath: string): HostNativeImage;
  createFromBuffer(buffer: Buffer): HostNativeImage;
  createFromBitmap(
    buffer: Buffer,
    options: { width: number; height: number; scaleFactor?: number },
  ): HostNativeImage;
  createFromDataURL(dataURL: string): HostNativeImage;
}

export interface HostClipboardItemLike {
  readonly types: readonly string[];
}

export interface HostClipboardItemConstructor {
  new (data?: Record<string, string | Blob | PromiseLike<string | Blob>>): HostClipboardItemLike;
}

export interface HostClipboard {
  readText(): string;
  writeText(text: string): void | Promise<void>;
  readHTML?(): string;
  writeHTML?(markup: string): void | Promise<void>;
  write(items: HostClipboardItemLike[] | Record<string, unknown>): void | Promise<void>;
  clear?(): void;
  availableFormats?(): string[];
  readImage?(): HostNativeImage;
  writeImage?(image: HostNativeImage): void;
}

export interface HostSafeStorage {
  isEncryptionAvailable(): boolean;
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>;
  getSelectedStorageBackend?(): string;
}

export interface HostNet {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  isOnline?(): boolean;
}

export interface HostProxyConfig {
  mode?: "direct" | "auto_detect" | "pac_script" | "fixed_servers" | "system";
  pacScript?: string;
  proxyRules?: string;
  proxyBypassRules?: string;
}

export interface HostSessionInstance {
  setProxy(config: HostProxyConfig): Promise<void>;
  resolveProxy?(url: string): Promise<string>;
}

export interface HostSession {
  readonly defaultSession: HostSessionInstance;
  fromPartition(partition: string): HostSessionInstance;
}

export interface HostDisplay {
  id: number;
  size: { width: number; height: number };
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
}

export interface HostScreen {
  getPrimaryDisplay(): HostDisplay;
  getAllDisplays(): HostDisplay[];
  getCursorScreenPoint(): { x: number; y: number };
  getDisplayNearestPoint?(point: { x: number; y: number }): HostDisplay;
}

export interface HostDesktopCapturerSource {
  id: string;
  name: string;
  thumbnail: HostNativeImage;
  display_id?: string;
  appIcon?: HostNativeImage | null;
}

export interface HostDesktopCapturerOptions {
  types: Array<"screen" | "window">;
  thumbnailSize?: { width: number; height: number };
  fetchWindowIcons?: boolean;
}

export interface HostDesktopCapturer {
  getSources(options: HostDesktopCapturerOptions): Promise<HostDesktopCapturerSource[]>;
}

export interface HostGlobalShortcut {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  unregisterAll(): void;
  isRegistered(accelerator: string): boolean;
}

export interface HostApp {
  isPackaged: boolean;
  isReady(): boolean;
  whenReady(): Promise<void>;
  getVersion(): string;
  getName(): string;
  setName(name: string): void;
  getAppPath(): string;
  getPath(name: string): string;
  setPath(name: string, value: string): void;
  relaunch(options?: { args?: string[]; execPath?: string }): void;
  quit(): void;
  exit(exitCode?: number): void;
  requestSingleInstanceLock?(): boolean;
  setAppUserModelId?(id: string): void;
  setLoginItemSettings?(settings: Record<string, unknown>): void;
  getLoginItemSettings?(): { openAtLogin: boolean };
  commandLine?: {
    appendSwitch(switchName: string, value?: string): void;
    getSwitchValue(switchName: string): string;
    hasSwitch(switchName: string): boolean;
  };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  once?(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
  emit?(event: string, ...args: unknown[]): boolean;
}

export interface HostPlatformRuntime {
  app: HostApp;
  dialog: HostDialog;
  shell: HostShell;
  clipboard: HostClipboard;
  ClipboardItem: HostClipboardItemConstructor;
  nativeImage: HostNativeImageFactory;
  safeStorage: HostSafeStorage;
  net: HostNet;
  session: HostSession;
  screen: HostScreen;
  desktopCapturer: HostDesktopCapturer;
  globalShortcut: HostGlobalShortcut;
  ipcMain: HostIpcMain;
}

// ============================================================================
// Default Pure-Node Headless Runtime Implementation
// ============================================================================

const HEADLESS_DEFAULT_DATA_DIR_NAME = ".agy-desktop-headless";
const MASTER_KEY_FILE_NAME = ".headless-master.key";
const MASTER_KEY_BYTES = 32;
const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const CIPHERTEXT_MAGIC = Buffer.from("AGYHL1", "ascii");

let headlessAppName = "agy-server";
const customPaths = new Map<string, string>();
const cachedMasterKeys = new Map<string, Buffer>();

function resolveHeadlessDataDir(): string {
  const fromOverride = customPaths.get("userData");
  if (fromOverride) {
    return fromOverride;
  }
  const fromEnv = process.env.AGY_HEADLESS_DATA_DIR?.trim();
  if (fromEnv) {
    return path.resolve(fromEnv);
  }
  return path.join(os.homedir(), HEADLESS_DEFAULT_DATA_DIR_NAME);
}

function getOrCreateMasterKey(): Buffer {
  const dataDir = resolveHeadlessDataDir();
  const keyFile = path.join(dataDir, MASTER_KEY_FILE_NAME);
  const cacheKey = process.platform === "win32" ? keyFile.toLowerCase() : keyFile;
  const cached = cachedMasterKeys.get(cacheKey);
  if (cached && cached.length === MASTER_KEY_BYTES) {
    return cached;
  }

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile);
      if (existing.length === MASTER_KEY_BYTES) {
        cachedMasterKeys.set(cacheKey, existing);
        return existing;
      }
      // Support hex-encoded 32-byte key if manually provisioned
      const trimmedHex = existing.toString("utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(trimmedHex)) {
        const decoded = Buffer.from(trimmedHex, "hex");
        cachedMasterKeys.set(cacheKey, decoded);
        return decoded;
      }
    }
  } catch {
    // Fall through to key generation
  }

  const key = crypto.randomBytes(MASTER_KEY_BYTES);
  const tmpPath = `${keyFile}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, key, { mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // Non-POSIX filesystems
  }
  try {
    fs.renameSync(tmpPath, keyFile);
  } catch {
    fs.writeFileSync(keyFile, key, { mode: 0o600 });
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
  try {
    fs.chmodSync(keyFile, 0o600);
  } catch {
    // Non-POSIX filesystems
  }

  cachedMasterKeys.set(cacheKey, key);
  return key;
}

function encryptWithMasterKey(plainText: string): Buffer {
  const key = getOrCreateMasterKey();
  const iv = crypto.randomBytes(AES_GCM_IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([CIPHERTEXT_MAGIC, iv, authTag, encrypted]);
}

function decryptWithMasterKey(payload: Buffer): string {
  const minLength = CIPHERTEXT_MAGIC.length + AES_GCM_IV_BYTES + AES_GCM_TAG_BYTES;
  if (payload.length < minLength) {
    throw new Error("Invalid headless safeStorage ciphertext length");
  }
  const magic = payload.subarray(0, CIPHERTEXT_MAGIC.length);
  if (!magic.equals(CIPHERTEXT_MAGIC)) {
    throw new Error("Unrecognized headless safeStorage ciphertext header");
  }
  const key = getOrCreateMasterKey();
  const ivStart = CIPHERTEXT_MAGIC.length;
  const tagStart = ivStart + AES_GCM_IV_BYTES;
  const dataStart = tagStart + AES_GCM_TAG_BYTES;
  const iv = payload.subarray(ivStart, tagStart);
  const authTag = payload.subarray(tagStart, dataStart);
  const ciphertext = payload.subarray(dataStart);

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

const stubNativeImage: HostNativeImage = {
  isEmpty: (): boolean => true,
  getSize: (): { width: number; height: number } => ({ width: 0, height: 0 }),
  toPNG: (): Buffer => Buffer.alloc(0),
  toJPEG: (_quality: number): Buffer => Buffer.alloc(0),
  toBitmap: (): Buffer => Buffer.alloc(0),
  toDataURL: (): string => "",
  crop: (): HostNativeImage => stubNativeImage,
  resize: (): HostNativeImage => stubNativeImage,
  setTemplateImage: (_option: boolean): void => {},
};

const defaultNativeImage: HostNativeImageFactory = {
  createEmpty: () => stubNativeImage,
  createFromPath: (_imagePath: string) => stubNativeImage,
  createFromBuffer: (_buffer: Buffer) => stubNativeImage,
  createFromBitmap: () => stubNativeImage,
  createFromDataURL: (_dataURL: string) => stubNativeImage,
};

let clipboardText = "";
let clipboardHtml = "";

class DefaultClipboardItem implements HostClipboardItemLike {
  readonly types: string[];
  constructor(data: Record<string, string | Blob | PromiseLike<string | Blob>> = {}) {
    this.types = Object.keys(data);
  }
}

const defaultClipboard: HostClipboard = {
  readText: (): string => clipboardText,
  writeText: (text: string): void => {
    clipboardText = text;
  },
  readHTML: (): string => clipboardHtml,
  writeHTML: (markup: string): void => {
    clipboardHtml = markup;
  },
  write: (): void => {},
  clear: (): void => {
    clipboardText = "";
    clipboardHtml = "";
  },
  availableFormats: (): string[] => {
    const formats: string[] = [];
    if (clipboardText) formats.push("text/plain");
    if (clipboardHtml) formats.push("text/html");
    return formats;
  },
  readImage: () => defaultNativeImage.createEmpty(),
  writeImage: (_image: HostNativeImage): void => {},
};

const defaultStubSession: HostSessionInstance = {
  setProxy: async (_config: HostProxyConfig): Promise<void> => {},
  resolveProxy: async (_url: string): Promise<string> => "DIRECT",
};

const defaultApp: HostApp = {
  isPackaged: false,
  isReady: (): boolean => false,
  whenReady: (): Promise<void> => Promise.resolve(),
  getVersion: (): string => "0.1.0-headless",
  getName: (): string => headlessAppName,
  setName: (name: string): void => {
    headlessAppName = name;
  },
  getAppPath: (): string => process.cwd(),
  getPath: (name: string): string => {
    const custom = customPaths.get(name);
    if (custom) {
      return custom;
    }
    const dataDir = resolveHeadlessDataDir();
    switch (name) {
      case "userData":
      case "appData":
        return dataDir;
      case "home":
        return os.homedir();
      case "temp":
        return os.tmpdir();
      case "logs":
        return path.join(dataDir, "logs");
      case "crashDumps":
        return path.join(dataDir, "crashDumps");
      case "desktop":
        return path.join(os.homedir(), "Desktop");
      case "documents":
        return path.join(os.homedir(), "Documents");
      case "downloads":
        return path.join(os.homedir(), "Downloads");
      default:
        return dataDir;
    }
  },
  setPath: (name: string, value: string): void => {
    customPaths.set(name, path.resolve(value));
  },
  relaunch: (): void => {},
  quit: (): void => {},
  exit: (_exitCode?: number): void => {},
  requestSingleInstanceLock: (): boolean => true,
  setAppUserModelId: (_id: string): void => {},
  setLoginItemSettings: (_settings: Record<string, unknown>): void => {},
  getLoginItemSettings: (): { openAtLogin: boolean } => ({ openAtLogin: false }),
  commandLine: {
    appendSwitch: (_switchName: string, _value?: string): void => {},
    getSwitchValue: (_switchName: string): string => "",
    hasSwitch: (_switchName: string): boolean => false,
  },
  on: (_event: string, _listener: (...args: unknown[]) => void) => defaultApp,
  once: (_event: string, _listener: (...args: unknown[]) => void) => defaultApp,
  off: (_event: string, _listener: (...args: unknown[]) => void) => defaultApp,
  removeListener: (_event: string, _listener: (...args: unknown[]) => void) => defaultApp,
  emit: (_event: string, ..._args: unknown[]): boolean => false,
};

const defaultPrimaryDisplay: HostDisplay = {
  id: 0,
  size: { width: 1920, height: 1080 },
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  scaleFactor: 1,
};

const defaultScreen: HostScreen = {
  getPrimaryDisplay: () => defaultPrimaryDisplay,
  getAllDisplays: () => [defaultPrimaryDisplay],
  getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  getDisplayNearestPoint: () => defaultPrimaryDisplay,
};

const defaultRuntime: HostPlatformRuntime = {
  app: defaultApp,
  dialog: {
    showOpenDialog: async (): Promise<HostOpenDialogResult> => ({
      canceled: true,
      filePaths: [],
    }),
    showSaveDialog: async (): Promise<HostSaveDialogResult> => ({
      canceled: true,
    }),
    showMessageBox: async (): Promise<HostMessageBoxResult> => ({
      response: 0,
      checkboxChecked: false,
    }),
    showErrorBox: (title: string, content: string): void => {
      console.error(`[agy-server] dialog.showErrorBox: ${title}: ${content}`);
    },
  },
  shell: {
    openExternal: async (url: string): Promise<void> => {
      console.info(`[agy-server] shell.openExternal ignored in headless mode: ${url}`);
    },
    openPath: async (targetPath: string): Promise<string> => {
      console.info(`[agy-server] shell.openPath ignored in headless mode: ${targetPath}`);
      return "";
    },
    showItemInFolder: (fullPath: string): void => {
      console.info(`[agy-server] shell.showItemInFolder ignored in headless mode: ${fullPath}`);
    },
    trashItem: async (fullPath: string): Promise<void> => {
      console.info(`[agy-server] shell.trashItem ignored in headless mode: ${fullPath}`);
    },
    beep: (): void => {},
  },
  clipboard: defaultClipboard,
  ClipboardItem: DefaultClipboardItem,
  nativeImage: defaultNativeImage,
  safeStorage: {
    isEncryptionAvailable: (): boolean => true,
    isAsyncEncryptionAvailable: async (): Promise<boolean> => true,
    encryptString: (plainText: string): Buffer => encryptWithMasterKey(plainText),
    decryptString: (encrypted: Buffer): string => decryptWithMasterKey(encrypted),
    encryptStringAsync: async (plainText: string): Promise<Buffer> =>
      encryptWithMasterKey(plainText),
    decryptStringAsync: async (
      encrypted: Buffer,
    ): Promise<{ result: string; shouldReEncrypt: boolean }> => ({
      result: decryptWithMasterKey(encrypted),
      shouldReEncrypt: false,
    }),
    getSelectedStorageBackend: (): string => "headless-aes-256-gcm",
  },
  net: {
    fetch: (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      globalThis.fetch(input, init),
    isOnline: (): boolean => true,
  },
  session: {
    defaultSession: defaultStubSession,
    fromPartition: (_partition: string) => defaultStubSession,
  },
  screen: defaultScreen,
  desktopCapturer: {
    getSources: async (): Promise<HostDesktopCapturerSource[]> => [],
  },
  globalShortcut: {
    register: (_accelerator: string, _callback: () => void): boolean => false,
    unregister: (_accelerator: string): void => {},
    unregisterAll: (): void => {},
    isRegistered: (_accelerator: string): boolean => false,
  },
  ipcMain: {
    handle: (_channel: string, _listener: HostIpcInvokeListener): void => {},
    handleOnce: (_channel: string, _listener: HostIpcInvokeListener): void => {},
    removeHandler: (_channel: string): void => {},
    on: (_channel: string, _listener: (...args: unknown[]) => void): void => {},
    once: (_channel: string, _listener: (...args: unknown[]) => void): void => {},
    off: (_channel: string, _listener: (...args: unknown[]) => void): void => {},
    removeListener: (_channel: string, _listener: (...args: unknown[]) => void): void => {},
    removeAllListeners: (_channel?: string): void => {},
  },
};

// ============================================================================
// Runtime Registry & Live Proxies
// ============================================================================

let activeRuntime: HostPlatformRuntime = { ...defaultRuntime };

/**
 * Registers host platform implementations (e.g. Electron modules in desktop mode,
 * or test doubles in unit tests). Merged on top of the current runtime so partial
 * overrides keep safe defaults for unspecified subsystems.
 */
export function registerHostPlatformRuntime(runtime: Partial<HostPlatformRuntime>): void {
  activeRuntime = {
    ...activeRuntime,
    ...runtime,
  };
}

/**
 * Restores the default pure-Node headless runtime (useful in test teardown).
 */
export function resetHostPlatformRuntime(): void {
  activeRuntime = { ...defaultRuntime };
}

/**
 * Returns the currently registered host platform runtime snapshot.
 */
export function getHostPlatformRuntime(): HostPlatformRuntime {
  return activeRuntime;
}

function createRuntimeProxy<K extends Exclude<keyof HostPlatformRuntime, "ClipboardItem">>(
  key: K,
): HostPlatformRuntime[K] {
  return new Proxy({} as HostPlatformRuntime[K], {
    get(_target, prop) {
      const target = activeRuntime[key] as unknown as Record<PropertyKey, unknown> | undefined;
      if (!target) return undefined;
      const value = Reflect.get(target, prop, target);
      if (typeof value === "function") {
        return value.bind(target);
      }
      return value;
    },
    set(_target, prop, value) {
      const target = activeRuntime[key] as unknown as Record<PropertyKey, unknown> | undefined;
      if (!target) return false;
      return Reflect.set(target, prop, value, target);
    },
    has(_target, prop) {
      const target = activeRuntime[key] as unknown as Record<PropertyKey, unknown> | undefined;
      return target ? prop in target : false;
    },
    ownKeys() {
      const target = activeRuntime[key] as unknown as Record<PropertyKey, unknown> | undefined;
      return target ? Reflect.ownKeys(target) : [];
    },
    getOwnPropertyDescriptor(_target, prop) {
      const target = activeRuntime[key] as unknown as Record<PropertyKey, unknown> | undefined;
      if (!target) return undefined;
      const desc = Reflect.getOwnPropertyDescriptor(target, prop);
      if (!desc) return undefined;
      return { ...desc, configurable: true };
    },
  });
}

export const app: HostApp = createRuntimeProxy("app");
export const dialog: HostDialog = createRuntimeProxy("dialog");
export const shell: HostShell = createRuntimeProxy("shell");
export const clipboard: HostClipboard = createRuntimeProxy("clipboard");
export const nativeImage: HostNativeImageFactory = createRuntimeProxy("nativeImage");
export const safeStorage: HostSafeStorage = createRuntimeProxy("safeStorage");
export const net: HostNet = createRuntimeProxy("net");
export const session: HostSession = createRuntimeProxy("session");
export const screen: HostScreen = createRuntimeProxy("screen");
export const desktopCapturer: HostDesktopCapturer = createRuntimeProxy("desktopCapturer");
export const globalShortcut: HostGlobalShortcut = createRuntimeProxy("globalShortcut");
export const ipcMain: HostIpcMain = createRuntimeProxy("ipcMain");

export const ClipboardItem: HostClipboardItemConstructor = new Proxy(DefaultClipboardItem, {
  construct(_target, args) {
    const Ctor = activeRuntime.ClipboardItem;
    return Reflect.construct(Ctor, args);
  },
});

export const hostPlatform: HostPlatformRuntime = {
  app,
  dialog,
  shell,
  clipboard,
  ClipboardItem,
  nativeImage,
  safeStorage,
  net,
  session,
  screen,
  desktopCapturer,
  globalShortcut,
  ipcMain,
};

export default hostPlatform;
