import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface RelayUserRecord {
  id: string;
  username: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: number;
}

export interface RelayHostRecord {
  hostId: string;
  userId: string;
  name: string;
  platform: string;
  desktopVersion: string;
  e2eePublicKey?: string;
  createdAt: number;
  lastSeenAt: number;
}

interface PersistedRelayData {
  jwtSecret: string;
  users: RelayUserRecord[];
  hosts: RelayHostRecord[];
}

export interface VerifiedRelayToken {
  userId: string;
  username: string;
  iat: number;
  exp: number;
}

const TOKEN_TTL_SEC = 90 * 24 * 60 * 60; // 90 days
const USERNAME_RE = /^[a-zA-Z0-9._@-]{2,48}$/;

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

function hashPassword(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString("hex");
}

function hashPasswordAsync(password: string, saltHex: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, saltHex, 64, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey.toString("hex"));
    });
  });
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class RelayAuthStore {
  private readonly dataFilePath: string | null;
  private readonly jwtSecret: string;
  private readonly usersByName = new Map<string, RelayUserRecord>();
  private readonly usersById = new Map<string, RelayUserRecord>();
  private readonly hostsById = new Map<string, RelayHostRecord>();

  constructor(
    options: {
      dataFilePath?: string | null;
      jwtSecret?: string;
      seedAdmin?: { username: string; password: string } | null;
    } = {},
  ) {
    this.dataFilePath = options.dataFilePath ?? null;
    const loaded = this.loadFromDisk();

    this.jwtSecret =
      options.jwtSecret?.trim() || loaded?.jwtSecret || crypto.randomBytes(32).toString("hex");

    if (loaded) {
      for (const user of loaded.users) {
        this.usersByName.set(user.username.toLowerCase(), user);
        this.usersById.set(user.id, user);
      }
      for (const host of loaded.hosts) {
        this.hostsById.set(host.hostId, host);
      }
    }

    if (
      options.seedAdmin &&
      options.seedAdmin.username.trim() &&
      options.seedAdmin.password.length >= 6 &&
      !this.usersByName.has(options.seedAdmin.username.trim().toLowerCase())
    ) {
      this.createUser(options.seedAdmin.username, options.seedAdmin.password);
    } else if (this.dataFilePath && !loaded) {
      this.saveToDisk();
    }
  }

  getUserCount(): number {
    return this.usersById.size;
  }

  createUser(rawUsername: string, password: string): RelayUserRecord {
    const username = rawUsername.trim();
    if (!USERNAME_RE.test(username)) {
      throw new Error("用户名需为 2-48 位字母、数字或 . _ @ -");
    }
    if (password.length < 6 || password.length > 128) {
      throw new Error("密码长度需为 6-128 位");
    }
    const key = username.toLowerCase();
    if (this.usersByName.has(key)) {
      throw new Error("该用户名已存在");
    }

    const salt = crypto.randomBytes(16).toString("hex");
    const record: RelayUserRecord = {
      id: `usr_${crypto.randomBytes(8).toString("hex")}`,
      username,
      passwordSalt: salt,
      passwordHash: hashPassword(password, salt),
      createdAt: Date.now(),
    };
    this.usersByName.set(key, record);
    this.usersById.set(record.id, record);
    this.saveToDisk();
    return record;
  }

  async createUserAsync(rawUsername: string, password: string): Promise<RelayUserRecord> {
    const username = rawUsername.trim();
    if (!USERNAME_RE.test(username)) {
      throw new Error("用户名需为 2-48 位字母、数字或 . _ @ -");
    }
    if (password.length < 6 || password.length > 128) {
      throw new Error("密码长度需为 6-128 位");
    }
    const key = username.toLowerCase();
    if (this.usersByName.has(key)) {
      throw new Error("该用户名已存在");
    }

    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = await hashPasswordAsync(password, salt);
    if (this.usersByName.has(key)) {
      throw new Error("该用户名已存在");
    }
    const record: RelayUserRecord = {
      id: `usr_${crypto.randomBytes(8).toString("hex")}`,
      username,
      passwordSalt: salt,
      passwordHash,
      createdAt: Date.now(),
    };
    this.usersByName.set(key, record);
    this.usersById.set(record.id, record);
    this.saveToDisk();
    return record;
  }

  verifyCredentials(rawUsername: string, password: string): RelayUserRecord | null {
    const key = rawUsername.trim().toLowerCase();
    const user = this.usersByName.get(key);
    if (!user) return null;
    const candidateHash = hashPassword(password, user.passwordSalt);
    if (!safeEqualHex(candidateHash, user.passwordHash)) {
      return null;
    }
    return user;
  }

  async verifyCredentialsAsync(
    rawUsername: string,
    password: string,
  ): Promise<RelayUserRecord | null> {
    const key = rawUsername.trim().toLowerCase();
    const user = this.usersByName.get(key);
    if (!user) return null;
    const candidateHash = await hashPasswordAsync(password, user.passwordSalt);
    if (!safeEqualHex(candidateHash, user.passwordHash)) {
      return null;
    }
    return user;
  }

  getUserById(userId: string): RelayUserRecord | null {
    return this.usersById.get(userId) ?? null;
  }

  signToken(user: RelayUserRecord): string {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = base64UrlEncode(
      JSON.stringify({
        sub: user.id,
        usr: user.username,
        iat: nowSec,
        exp: nowSec + TOKEN_TTL_SEC,
      }),
    );
    const signingInput = `${header}.${payload}`;
    const sig = crypto
      .createHmac("sha256", this.jwtSecret)
      .update(signingInput)
      .digest("base64url");
    return `${signingInput}.${sig}`;
  }

  verifyToken(token: string | null | undefined): VerifiedRelayToken | null {
    if (!token) return null;
    const parts = token.trim().split(".");
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    if (!header || !payload || !sig) return null;

    const expectedSig = crypto
      .createHmac("sha256", this.jwtSecret)
      .update(`${header}.${payload}`)
      .digest();
    let actualSig: Buffer;
    try {
      actualSig = base64UrlDecode(sig);
    } catch {
      return null;
    }
    if (expectedSig.length !== actualSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;

    try {
      const parsed = JSON.parse(base64UrlDecode(payload).toString("utf8")) as {
        sub?: unknown;
        usr?: unknown;
        iat?: unknown;
        exp?: unknown;
      };
      if (
        typeof parsed.sub !== "string" ||
        typeof parsed.usr !== "string" ||
        typeof parsed.iat !== "number" ||
        typeof parsed.exp !== "number"
      ) {
        return null;
      }
      if (Math.floor(Date.now() / 1000) >= parsed.exp) {
        return null;
      }
      if (!this.usersById.has(parsed.sub)) {
        return null;
      }
      return {
        userId: parsed.sub,
        username: parsed.usr,
        iat: parsed.iat,
        exp: parsed.exp,
      };
    } catch {
      return null;
    }
  }

  upsertHost(input: {
    hostId: string;
    userId: string;
    name: string;
    platform: string;
    desktopVersion: string;
    e2eePublicKey?: string;
  }): RelayHostRecord {
    const existing = this.hostsById.get(input.hostId);
    if (existing && existing.userId !== input.userId) {
      throw new Error("Host ID is already registered to another user");
    }
    const now = Date.now();
    const cleanedPubKey =
      typeof input.e2eePublicKey === "string" &&
      /^[A-Za-z0-9_-]{40,260}$/.test(input.e2eePublicKey.trim())
        ? input.e2eePublicKey.trim()
        : existing?.e2eePublicKey;
    const record: RelayHostRecord = {
      hostId: input.hostId,
      userId: input.userId,
      name: input.name.trim().slice(0, 64) || "AGY Desktop",
      platform: input.platform.trim().slice(0, 32) || "desktop",
      desktopVersion: input.desktopVersion.trim().slice(0, 32) || "0.1.0",
      ...(cleanedPubKey ? { e2eePublicKey: cleanedPubKey } : {}),
      createdAt: existing?.createdAt ?? now,
      lastSeenAt: now,
    };
    this.hostsById.set(record.hostId, record);
    this.saveToDisk();
    return record;
  }

  touchHost(hostId: string): void {
    const existing = this.hostsById.get(hostId);
    if (!existing) return;
    existing.lastSeenAt = Date.now();
  }

  getHost(hostId: string): RelayHostRecord | null {
    return this.hostsById.get(hostId) ?? null;
  }

  listHostsForUser(userId: string): RelayHostRecord[] {
    return Array.from(this.hostsById.values())
      .filter((h) => h.userId === userId)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  deleteHostForUser(userId: string, hostId: string): boolean {
    const existing = this.hostsById.get(hostId);
    if (!existing || existing.userId !== userId) return false;
    this.hostsById.delete(hostId);
    this.saveToDisk();
    return true;
  }

  private loadFromDisk(): PersistedRelayData | null {
    if (!this.dataFilePath || !fs.existsSync(this.dataFilePath)) {
      return null;
    }
    try {
      const raw = JSON.parse(
        fs.readFileSync(this.dataFilePath, "utf8"),
      ) as Partial<PersistedRelayData>;
      if (
        typeof raw.jwtSecret !== "string" ||
        !Array.isArray(raw.users) ||
        !Array.isArray(raw.hosts)
      ) {
        return null;
      }
      return {
        jwtSecret: raw.jwtSecret,
        users: raw.users,
        hosts: raw.hosts,
      };
    } catch {
      return null;
    }
  }

  private saveToDisk(): void {
    if (!this.dataFilePath) return;
    const dir = path.dirname(this.dataFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const data: PersistedRelayData = {
      jwtSecret: this.jwtSecret,
      users: Array.from(this.usersById.values()),
      hosts: Array.from(this.hostsById.values()),
    };
    const tmp = `${this.dataFilePath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, this.dataFilePath);
  }
}
