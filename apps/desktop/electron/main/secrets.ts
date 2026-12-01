import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { safeStorage } from "electron";

const ENCRYPTED_MAGIC = Buffer.from("AGYSEC1:ENC:", "ascii");
const PLAINTEXT_MAGIC = Buffer.from("AGYSEC1:RAW:", "ascii");

function hasPrefix(buf: Buffer, prefix: Buffer): boolean {
  return buf.length >= prefix.length && buf.subarray(0, prefix.length).equals(prefix);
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

  constructor(userDataDir: string) {
    this.secretsDir = path.join(userDataDir, "secrets");
    fs.mkdirSync(this.secretsDir, { recursive: true, mode: 0o700 });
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
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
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
    const value = options?.preserveWhitespace ? plaintext : plaintext.trim();
    if (!value) {
      this.delete(name);
      return { encrypted: this.isEncryptionAvailable() };
    }
    let encrypted = false;
    if (this.isEncryptionAvailable()) {
      const ciphertext = safeStorage.encryptString(value);
      writeRestrictedFileAtomic(file, Buffer.concat([ENCRYPTED_MAGIC, ciphertext]));
      encrypted = true;
    } else {
      if (this.isFileEncrypted(file)) {
        throw new Error(
          "Refused to overwrite encrypted secret with plaintext while OS keychain encryption is unavailable.",
        );
      }
      if (options?.allowPlaintextFallback === false) {
        throw new Error("OS keychain encryption is unavailable and plaintext fallback is disabled.");
      }
      writeRestrictedFileAtomic(
        file,
        Buffer.concat([PLAINTEXT_MAGIC, Buffer.from(value, "utf8")]),
      );
    }
    // Remove legacy unsanitized filename if present after migrating
    const legacy = this.legacyKeyFile(name);
    if (legacy) {
      try {
        fs.rmSync(legacy, { force: true });
      } catch {
        // ignore
      }
    }
    return { encrypted };
  }

  private readSecretFile(file: string): { value: string; needsUpgrade: boolean } | null {
    if (!fs.existsSync(file)) return null;
    try {
      const buf = fs.readFileSync(file);
      if (buf.length === 0) return null;
      if (hasPrefix(buf, ENCRYPTED_MAGIC)) {
        if (!this.isEncryptionAvailable()) return null;
        return {
          value: safeStorage.decryptString(buf.subarray(ENCRYPTED_MAGIC.length)),
          needsUpgrade: false,
        };
      }
      if (hasPrefix(buf, PLAINTEXT_MAGIC)) {
        return {
          value: buf.subarray(PLAINTEXT_MAGIC.length).toString("utf8"),
          needsUpgrade: this.isEncryptionAvailable(),
        };
      }
      // Legacy unprefixed format compatibility
      if (this.isEncryptionAvailable()) {
        try {
          return {
            value: safeStorage.decryptString(buf),
            needsUpgrade: true,
          };
        } catch {
          return null;
        }
      }
      return {
        value: buf.toString("utf8"),
        needsUpgrade: false,
      };
    } catch {
      return null;
    }
  }

  get(name: string): string | null {
    const primary = this.readSecretFile(this.keyFile(name));
    if (primary !== null) {
      if (primary.needsUpgrade) {
        try {
          this.set(name, primary.value, { preserveWhitespace: true });
        } catch {
          // Best-effort format upgrade
        }
      }
      return primary.value;
    }
    const legacy = this.legacyKeyFile(name);
    if (!legacy) return null;
    const migrated = this.readSecretFile(legacy);
    if (migrated !== null) {
      try {
        this.set(name, migrated.value, { preserveWhitespace: true });
      } catch {
        // Best-effort migration
      }
      return migrated.value;
    }
    return null;
  }

  has(name: string): boolean {
    return this.get(name) !== null;
  }

  delete(name: string): void {
    try {
      fs.rmSync(this.keyFile(name), { force: true });
    } catch {
      // ignore
    }
    const legacy = this.legacyKeyFile(name);
    if (legacy) {
      try {
        fs.rmSync(legacy, { force: true });
      } catch {
        // ignore
      }
    }
  }
}
