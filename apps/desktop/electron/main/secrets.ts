import fs from "node:fs";
import path from "node:path";
import { safeStorage } from "electron";

export class SecretStore {
  private readonly secretsDir: string;

  constructor(userDataDir: string) {
    this.secretsDir = path.join(userDataDir, "secrets");
    fs.mkdirSync(this.secretsDir, { recursive: true });
  }

  private keyFile(name: string): string {
    return path.join(this.secretsDir, `${name}.bin`);
  }

  set(name: string, plaintext: string): void {
    const file = this.keyFile(name);
    const trimmed = plaintext.trim();
    if (!trimmed) {
      this.delete(name);
      return;
    }
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(trimmed);
      fs.writeFileSync(file, encrypted);
    } else {
      fs.writeFileSync(file, Buffer.from(trimmed, "utf8"));
    }
  }

  get(name: string): string | null {
    const file = this.keyFile(name);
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

  has(name: string): boolean {
    return this.get(name) !== null;
  }

  delete(name: string): void {
    try {
      fs.rmSync(this.keyFile(name), { force: true });
    } catch {
      // ignore
    }
  }
}
