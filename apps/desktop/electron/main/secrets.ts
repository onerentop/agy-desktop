import fs from "node:fs";
import path from "node:path";
import { safeStorage } from "electron";

export class SecretStore {
  private readonly secretsDir: string;

  constructor(userDataDir: string) {
    this.secretsDir = path.join(userDataDir, "secrets");
    fs.mkdirSync(this.secretsDir, { recursive: true });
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

  set(
    name: string,
    plaintext: string,
    options?: { preserveWhitespace?: boolean },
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
      fs.writeFileSync(file, ciphertext);
      encrypted = true;
    } else {
      fs.writeFileSync(file, Buffer.from(value, "utf8"));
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

  private readSecretFile(file: string): string | null {
    if (!fs.existsSync(file)) return null;
    try {
      const buf = fs.readFileSync(file);
      if (buf.length === 0) return null;
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(buf);
      }
      return buf.toString("utf8");
    } catch {
      return null;
    }
  }

  get(name: string): string | null {
    const primary = this.readSecretFile(this.keyFile(name));
    if (primary !== null) return primary;
    const legacy = this.legacyKeyFile(name);
    if (!legacy) return null;
    const migrated = this.readSecretFile(legacy);
    if (migrated !== null) {
      try {
        this.set(name, migrated, { preserveWhitespace: true });
      } catch {
        // Best-effort migration
      }
    }
    return migrated;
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
