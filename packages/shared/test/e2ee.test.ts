import { describe, expect, it } from "vitest";
import {
  computeE2eeKeyFingerprint,
  decryptE2eeJson,
  deriveE2eeSharedKey,
  encryptE2eeJson,
  generateE2eeKeyPair,
  isE2eeCryptoAvailable,
  isValidE2eePublicKey,
} from "../src/e2ee.ts";

describe("E2EE (ECDH P-256 + HKDF-SHA256 + AES-256-GCM)", () => {
  it("generates P-256 keypairs, derives identical shared keys, and roundtrips JSON payloads", async () => {
    expect(isE2eeCryptoAvailable()).toBe(true);
    const host = await generateE2eeKeyPair();
    const client = await generateE2eeKeyPair();

    expect(isValidE2eePublicKey(host.publicKey)).toBe(true);
    expect(isValidE2eePublicKey(client.publicKey)).toBe(true);

    const fp1 = await computeE2eeKeyFingerprint(host.publicKey);
    const fp2 = await computeE2eeKeyFingerprint(host.publicKey);
    expect(fp1).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(fp1).toBe(fp2);

    const context = "host_demo_1";
    const clientKey = await deriveE2eeSharedKey(client.privateKey, host.publicKey, context);
    const hostKey = await deriveE2eeSharedKey(host.privateKey, client.publicKey, context);

    const payload = {
      method: "POST",
      path: "/api/sessions/s1/prompt",
      body: JSON.stringify({ text: "加密测试消息 🔐" }),
    };
    const envelope = await encryptE2eeJson(clientKey, client.publicKey, payload, "req:host_demo_1");
    expect(envelope.ct).not.toContain("加密测试消息");

    const decrypted = await decryptE2eeJson<typeof payload>(hostKey, envelope, "req:host_demo_1");
    expect(decrypted).toEqual(payload);
  });

  it("rejects tampered ciphertext, wrong AAD, or mismatched peer keys", async () => {
    const host = await generateE2eeKeyPair();
    const client = await generateE2eeKeyPair();
    const attacker = await generateE2eeKeyPair();

    const clientKey = await deriveE2eeSharedKey(client.privateKey, host.publicKey, "host_1");
    const hostKey = await deriveE2eeSharedKey(host.privateKey, client.publicKey, "host_1");
    const attackerKey = await deriveE2eeSharedKey(attacker.privateKey, host.publicKey, "host_1");

    const env = await encryptE2eeJson(
      clientKey,
      client.publicKey,
      { secret: "top-secret" },
      "aad-1",
    );

    await expect(decryptE2eeJson(hostKey, env, "aad-wrong")).rejects.toThrow();
    await expect(decryptE2eeJson(attackerKey, env, "aad-1")).rejects.toThrow();

    const tampered = { ...env, ct: `${env.ct.slice(0, -2)}AA` };
    await expect(decryptE2eeJson(hostKey, tampered, "aad-1")).rejects.toThrow();
  });
});
