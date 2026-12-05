import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { safeStorage } from "./hostPlatform.ts";

const ENCRYPTED_MAGIC = Buffer.from("AGYSEC1:ENC:", "ascii");
const PLAINTEXT_MAGIC = Buffer.from("AGYSEC1:RAW:", "ascii");

export interface AsyncSafeStorageAdapter {
  isAsyncEncryptionAvailable: () => Promise<boolean>;
  encryptStringAsync: (plainText: string) => Promise<Buffer>;
  decryptStringAsync: (
    encrypted: Buffer,
  ) => Promise<{ result: string; shouldReEncrypt?: boolean }>;
}

const DEFAULT_ELECTRON_ASYNC_STORAGE: AsyncSafeStorageAdapter = {
  isAsyncEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encryptStringAsync: (plainText) => safeStorage.encryptStringAsync(plainText),
  decryptStringAsync: (encrypted) => safeStorage.decryptStringAsync(encrypted),
};

function hasPrefix(buf: Buffer, prefix: Buffer): boolean {
  return buf.length >= prefix.length && buf.subarray(0, prefix.length).equals(prefix);
}

function normalizeCacheKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function writeRestrictedFileAtomic(filePath: string, data: Buffer): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, data, { mode: 0o600 });
  try {
    fs.chmodSync(tmpPath, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod semantics
  }
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.writeFileSync(filePath, data, { mode: 0o600 });
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore
  }
}

export class SecretStore {
  private readonly secretsDir: string;
  private readonly storage: AsyncSafeStorageAdapter;
  private encryptionAvailable = false;
  private initPromise: Promise<void> | null = null;
  private readonly cacheByFile = new Map<string, string>();
  private readonly fileVersion = new Map<string, number>();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    userDataDir: string,
    options?: {
      storageAdapter?: AsyncSafeStorageAdapter;
    },
  ) {
    this.secretsDir = path.join(userDataDir, "secrets");
    this.storage = options?.storageAdapter ?? DEFAULT_ELECTRON_ASYNC_STORAGE;
    fs.mkdirSync(this.secretsDir, { recursive: true, mode: 0o700 });
  }

  /**
   * Initializes Electron's async safeStorage backend and preloads/decrypts existing secret files
   * into memory so callers can continue using synchronous get()/has()/set()/delete() without
   * triggering deprecated synchronous safeStorage APIs.
   */
  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.performInit();
    return this.initPromise;
  }

  private async performInit(): Promise<void> {
    try {
      this.encryptionAvailable = Boolean(await this.storage.isAsyncEncryptionAvailable());
    } catch {
      this.encryptionAvailable = false;
    }

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(this.secretsDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".bin")) continue;
      const file = path.join(this.secretsDir, entry.name);
      const cacheKey = normalizeCacheKey(file);
      let buf: Buffer;
      try {
        buf = await fs.promises.readFile(file);
      } catch {
        continue;
      }
      if (buf.length === 0) continue;

      if (hasPrefix(buf, ENCRYPTED_MAGIC)) {
        if (!this.encryptionAvailable) continue;
        try {
          const decrypted = await this.storage.decryptStringAsync(
            buf.subarray(ENCRYPTED_MAGIC.length),
          );
          if (!this.fileVersion.has(cacheKey)) {
            this.cacheByFile.set(cacheKey, decrypted.result);
          }
          if (decrypted.shouldReEncrypt) {
            await this.encryptAndWriteFileAsync(file, decrypted.result);
          }
        } catch {
          // Corrupt or undecryptable entry
        }
        continue;
      }

      if (hasPrefix(buf, PLAINTEXT_MAGIC)) {
        const value = buf.subarray(PLAINTEXT_MAGIC.length).toString("utf8");
        if (!this.fileVersion.has(cacheKey)) {
          this.cacheByFile.set(cacheKey, value);
        }
        if (this.encryptionAvailable) {
          await this.encryptAndWriteFileAsync(file, value).catch(() => {});
        }
        continue;
      }

      // Legacy unprefixed format compatibility
      if (this.encryptionAvailable) {
        try {
          const decrypted = await this.storage.decryptStringAsync(buf);
          if (!this.fileVersion.has(cacheKey)) {
            this.cacheByFile.set(cacheKey, decrypted.result);
          }
          await this.encryptAndWriteFileAsync(file, decrypted.result).catch(() => {});
          continue;
        } catch {
          // Fall through to raw UTF-8 check only if clearly not binary ciphertext
        }
      }
      const rawValue = buf.toString("utf8");
      if (!this.fileVersion.has(cacheKey)) {
        this.cacheByFile.set(cacheKey, rawValue);
      }
    }
  }

  private async encryptAndWriteFileAsync(file: string, value: string): Promise<void> {
    const ciphertext = await this.storage.encryptStringAsync(value);
    writeRestrictedFileAtomic(file, Buffer.concat([ENCRYPTED_MAGIC, ciphertext]));
  }

  private bumpVersion(cacheKey: string): number {
    const next = (this.fileVersion.get(cacheKey) ?? 0) + 1;
    this.fileVersion.set(cacheKey, next);
    return next;
  }

  private enqueueWrite(task: () => Promise<void>): void {
    this.writeQueue = this.writeQueue.then(task).catch((err) => {
      console.error("[secrets] Async secret persistence failed:", err);
    });
  }

  async flush(): Promise<void> {
    if (this.initPromise) {
      await this.initPromise.catch(() => {});
    }
    await this.writeQueue;
  }

  private sanitizeKeyName(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error("Secret key name cannot be empty");
    }
    const encoded = trimmed.replace(
      /[^a-zA-Z0-9._-]/g,
      (ch) => `_x${ch.charCodeAt(0).toString(16)}_`,
    );
    return encoded === "." || encoded === ".." ? `_k_${encoded}` : encoded;
  }

  private keyFile(name: string): string {
    return path.join(this.secretsDir, `${this.sanitizeKeyName(name)}.bin`);
  }

  private legacyKeyFile(name: string): string | null {
    if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) {
      return null;
    }
    const candidate = path.join(this.secretsDir, `${name}.bin`);
    return candidate === this.keyFile(name) ? null : candidate;
  }

  isEncryptionAvailable(): boolean {
    return this.encryptionAvailable;
  }

  private isFileEncrypted(file: string): boolean {
    try {
      if (!fs.existsSync(file)) return false;
      const buf = fs.readFileSync(file);
      return hasPrefix(buf, ENCRYPTED_MAGIC);
    } catch {
      return false;
    }
  }

  set(
    name: string,
    plaintext: string,
    options?: { preserveWhitespace?: boolean; allowPlaintextFallback?: boolean },
  ): { encrypted: boolean } {
    const file = this.keyFile(name);
    const cacheKey = normalizeCacheKey(file);
    const value = options?.preserveWhitespace ? plaintext : plaintext.trim();
    if (!value) {
      this.delete(name);
      return { encrypted: this.encryptionAvailable };
    }

    const legacy = this.legacyKeyFile(name);
    const legacyKey = legacy ? normalizeCacheKey(legacy) : null;

    if (this.encryptionAvailable) {
      this.cacheByFile.set(cacheKey, value);
      if (legacyKey) this.cacheByFile.delete(legacyKey);
      const version = this.bumpVersion(cacheKey);
      this.enqueueWrite(async () => {
        if (this.fileVersion.get(cacheKey) !== version) return;
        await this.encryptAndWriteFileAsync(file, value);
        if (legacy) {
          try {
            fs.rmSync(legacy, { force: true });
          } catch {
            // ignore
          }
        }
      });
      return { encrypted: true };
    }

    if (this.isFileEncrypted(file)) {
      throw new Error(
        "Refused to overwrite encrypted secret with plaintext while OS keychain encryption is unavailable.",
      );
    }
    if (options?.allowPlaintextFallback === false) {
      throw new Error("OS keychain encryption is unavailable and plaintext fallback is disabled.");
    }
    this.cacheByFile.set(cacheKey, value);
    if (legacyKey) this.cacheByFile.delete(legacyKey);
    this.bumpVersion(cacheKey);
    writeRestrictedFileAtomic(
      file,
      Buffer.concat([PLAINTEXT_MAGIC, Buffer.from(value, "utf8")]),
    );
    if (legacy) {
      try {
        fs.rmSync(legacy, { force: true });
      } catch {
        // ignore
      }
    }
    return { encrypted: false };
  }

  private readPlaintextFileSync(file: string): string | null {
    if (!fs.existsSync(file)) return null;
    try {
      const buf = fs.readFileSync(file);
      if (buf.length === 0) return null;
      if (hasPrefix(buf, ENCRYPTED_MAGIC)) {
        return null;
      }
      if (hasPrefix(buf, PLAINTEXT_MAGIC)) {
        return buf.subarray(PLAINTEXT_MAGIC.length).toString("utf8");
      }
      return buf.toString("utf8");
    } catch {
      return null;
    }
  }

  get(name: string): string | null {
    const primaryFile = this.keyFile(name);
    const primaryKey = normalizeCacheKey(primaryFile);
    const cachedPrimary = this.cacheByFile.get(primaryKey);
    if (cachedPrimary !== undefined) {
      return cachedPrimary;
    }

    const diskPrimary = this.readPlaintextFileSync(primaryFile);
    if (diskPrimary !== null) {
      this.cacheByFile.set(primaryKey, diskPrimary);
      if (this.encryptionAvailable) {
        try {
          this.set(name, diskPrimary, { preserveWhitespace: true });
        } catch {
          // Best-effort format upgrade
        }
      }
      return diskPrimary;
    }

    const legacy = this.legacyKeyFile(name);
    if (!legacy) return null;
    const legacyKey = normalizeCacheKey(legacy);
    const cachedLegacy = this.cacheByFile.get(legacyKey);
    const legacyVal = cachedLegacy !== undefined ? cachedLegacy : this.readPlaintextFileSync(legacy);
    if (legacyVal !== null) {
      try {
        this.set(name, legacyVal, { preserveWhitespace: true });
      } catch {
        // Best-effort migration
      }
      return legacyVal;
    }
    return null;
  }

  has(name: string): boolean {
    return this.get(name) !== null;
  }

  delete(name: string): void {
    const primary = this.keyFile(name);
    const legacy = this.legacyKeyFile(name);
    for (const file of [primary, legacy]) {
      if (!file) continue;
      const cacheKey = normalizeCacheKey(file);
      this.cacheByFile.delete(cacheKey);
      const version = this.bumpVersion(cacheKey);
      if (this.encryptionAvailable) {
        this.enqueueWrite(async () => {
          if (this.fileVersion.get(cacheKey) !== version) return;
          try {
            if (fs.existsSync(file)) fs.unlinkSync(file);
          } catch {
            // ignore
          }
        });
      } else {
        try {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } catch {
          // ignore
        }
      }
    }
  }
}
