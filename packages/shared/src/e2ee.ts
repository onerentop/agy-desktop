/**
 * Isomorphic End-to-End Encryption (E2EE) helpers using native WebCrypto API
 * (ECDH P-256 + HKDF-SHA256 + AES-256-GCM).
 *
 * Works identically in Node.js 22+, Electron, modern browsers, iOS WKWebView (14.5+),
 * and Android System WebView without any third-party cryptographic dependencies.
 */

export const E2EE_PROTOCOL_VERSION = 1 as const;
export const E2EE_ALGORITHM_LABEL = "ECDH-P256-HKDF-AES256GCM" as const;
const HKDF_SALT_UTF8 = "agy-desktop-relay-e2ee-v1";

export interface E2eeKeyPairSerialized {
  publicKey: string; // SPKI DER encoded as base64url
  privateKey: string; // PKCS8 DER encoded as base64url
}

export interface E2eeEnvelope {
  v: typeof E2EE_PROTOCOL_VERSION;
  alg: typeof E2EE_ALGORITHM_LABEL;
  senderPubKey: string;
  iv: string; // 12-byte random nonce as base64url
  ct: string; // ciphertext + GCM auth tag as base64url
}

export interface E2eeRpcRequestPayload {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string | null;
  bodyEncoding?: "utf8" | "base64";
}

export interface E2eeRpcResponsePayload {
  status: number;
  headers: Record<string, string>;
  body: string;
  bodyEncoding?: "utf8" | "base64";
}

export type E2eeCryptoKey = Awaited<ReturnType<typeof globalThis.crypto.subtle.importKey>>;

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      "WebCrypto SubtleCrypto is unavailable in this context (requires HTTPS, localhost, or native runtime)",
    );
  }
  return subtle;
}

export function isE2eeCryptoAvailable(): boolean {
  return Boolean(
    globalThis.crypto &&
      typeof globalThis.crypto.getRandomValues === "function" &&
      globalThis.crypto.subtle &&
      typeof globalThis.crypto.subtle.generateKey === "function",
  );
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(raw: string): Uint8Array<ArrayBuffer> {
  const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(padded, "base64");
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function utf8ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text);
  const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  copy.set(encoded);
  return copy;
}

export function isValidE2eePublicKey(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed.length < 40 || trimmed.length > 260) return false;
  return /^[A-Za-z0-9_-]+$/.test(trimmed);
}

export async function generateE2eeKeyPair(): Promise<E2eeKeyPairSerialized> {
  const subtle = getSubtle();
  const pair = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as { publicKey: E2eeCryptoKey; privateKey: E2eeCryptoKey };
  const spki = new Uint8Array(await subtle.exportKey("spki", pair.publicKey));
  const pkcs8 = new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey));
  return {
    publicKey: bytesToBase64Url(spki),
    privateKey: bytesToBase64Url(pkcs8),
  };
}

/**
 * Computes a short human-verifiable fingerprint (`XXXX-XXXX`) from an SPKI public key.
 */
export async function computeE2eeKeyFingerprint(publicKeyB64: string): Promise<string> {
  const subtle = getSubtle();
  const spki = base64UrlToBytes(publicKeyB64.trim());
  const digest = new Uint8Array(await subtle.digest("SHA-256", spki));
  const hex = Array.from(digest.subarray(0, 4))
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join("");
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

export async function deriveE2eeSharedKey(
  myPrivateKeyB64: string,
  peerPublicKeyB64: string,
  contextInfo: string,
): Promise<E2eeCryptoKey> {
  const subtle = getSubtle();
  const [privKey, pubKey] = await Promise.all([
    subtle.importKey(
      "pkcs8",
      base64UrlToBytes(myPrivateKeyB64),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    ),
    subtle.importKey(
      "spki",
      base64UrlToBytes(peerPublicKeyB64),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      [],
    ),
  ]);

  const sharedBits = await subtle.deriveBits({ name: "ECDH", public: pubKey }, privKey, 256);
  const hkdfKey = await subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: utf8ToBytes(HKDF_SALT_UTF8),
      info: utf8ToBytes(contextInfo),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptE2eeText(
  sharedKey: E2eeCryptoKey,
  senderPubKey: string,
  plaintext: string,
  aad?: string,
): Promise<E2eeEnvelope> {
  const subtle = getSubtle();
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(iv);
  const params = {
    name: "AES-GCM" as const,
    iv,
    ...(aad ? { additionalData: utf8ToBytes(aad) } : {}),
  };
  const encrypted = await subtle.encrypt(params, sharedKey, utf8ToBytes(plaintext));
  return {
    v: E2EE_PROTOCOL_VERSION,
    alg: E2EE_ALGORITHM_LABEL,
    senderPubKey,
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(encrypted)),
  };
}

export async function decryptE2eeText(
  sharedKey: E2eeCryptoKey,
  envelope: E2eeEnvelope,
  expectedAad?: string,
): Promise<string> {
  if (
    !envelope ||
    envelope.v !== E2EE_PROTOCOL_VERSION ||
    envelope.alg !== E2EE_ALGORITHM_LABEL ||
    typeof envelope.iv !== "string" ||
    typeof envelope.ct !== "string"
  ) {
    throw new Error("Invalid E2EE envelope format");
  }
  const subtle = getSubtle();
  const iv = base64UrlToBytes(envelope.iv);
  if (iv.byteLength !== 12) {
    throw new Error("Invalid E2EE IV length");
  }
  const ct = base64UrlToBytes(envelope.ct);
  const params = {
    name: "AES-GCM" as const,
    iv,
    ...(expectedAad ? { additionalData: utf8ToBytes(expectedAad) } : {}),
  };
  const plainBuf = await subtle.decrypt(params, sharedKey, ct);
  return new TextDecoder().decode(plainBuf);
}

export async function encryptE2eeJson(
  sharedKey: E2eeCryptoKey,
  senderPubKey: string,
  payload: unknown,
  aad?: string,
): Promise<E2eeEnvelope> {
  return encryptE2eeText(sharedKey, senderPubKey, JSON.stringify(payload), aad);
}

export async function decryptE2eeJson<T = unknown>(
  sharedKey: E2eeCryptoKey,
  envelope: E2eeEnvelope,
  expectedAad?: string,
): Promise<T> {
  const text = await decryptE2eeText(sharedKey, envelope, expectedAad);
  return JSON.parse(text) as T;
}

export function isE2eeEnvelope(value: unknown): value is E2eeEnvelope {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.v === E2EE_PROTOCOL_VERSION &&
    obj.alg === E2EE_ALGORITHM_LABEL &&
    typeof obj.senderPubKey === "string" &&
    typeof obj.iv === "string" &&
    typeof obj.ct === "string"
  );
}
