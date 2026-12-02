import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  decryptE2eeJson,
  decryptE2eeText,
  deriveE2eeSharedKey,
  type E2eeRpcResponsePayload,
  encryptE2eeJson,
  generateE2eeKeyPair,
  isE2eeEnvelope,
} from "../../../packages/shared/src/e2ee.ts";
import { RelayTunnelClient } from "../../desktop/electron/main/relayClient.ts";
import { AgyRelayServer } from "../src/relayServer.ts";

describe("Relay E2EE End-to-End Blind Tunnel", () => {
  let relay: AgyRelayServer | null = null;
  let localBackend: http.Server | null = null;
  let client: RelayTunnelClient | null = null;

  afterEach(async () => {
    await client?.dispose();
    client = null;
    await relay?.stop();
    relay = null;
    if (localBackend) {
      const srv = localBackend;
      localBackend = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("publishes host P-256 public key, tunnels encrypted RPC & SSE, and enforces requireE2ee", async () => {
    const internalToken = "local-e2ee-token";
    const issuedTickets = new Set<string>();
    const receivedPrompts: string[] = [];

    localBackend = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/api/events") {
        const ticket = url.searchParams.get("ticket") ?? "";
        if (!issuedTickets.has(ticket)) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid ticket" }));
          return;
        }
        issuedTickets.delete(ticket);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write('event: agy\ndata: {"type":"text_delta","delta":"绝密流式输出"}\n\n');
        setTimeout(() => {
          if (!res.writableEnded) res.end();
        }, 40);
        return;
      }

      if (req.headers.authorization !== `Bearer ${internalToken}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/events/ticket") {
        const ticket = `tkt_${Math.random().toString(36).slice(2, 10)}`;
        issuedTickets.add(ticket);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ticket, expiresInMs: 30_000 }));
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/sessions/s1/prompt") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { text?: string };
          receivedPrompts.push(parsed.text ?? "");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, echo: parsed.text }));
        });
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, path: url.pathname }));
    });

    await new Promise<void>((resolve) => localBackend!.listen(0, "127.0.0.1", () => resolve()));
    const localPort = (localBackend.address() as { port: number }).port;

    relay = new AgyRelayServer({ host: "127.0.0.1", port: 0, allowRegistration: true });
    await relay.start();
    const relayBaseUrl = `http://127.0.0.1:${relay.port}`;

    client = new RelayTunnelClient({
      ensureLocalBackend: async () => ({ port: localPort, token: internalToken }),
    });

    const state = await client.loginAndConnect({
      relayUrl: relayBaseUrl,
      username: "alice_e2ee",
      password: "strong-password-123",
      register: true,
      hostName: "Workstation",
    });
    expect(state.status).toBe("connected");
    expect(state.e2eePublicKey).toBeTruthy();
    expect(state.e2eeFingerprint).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);

    // Mobile logs into relay and discovers host + e2eePublicKey
    const loginRes = await fetch(`${relayBaseUrl}/relay/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice_e2ee", password: "strong-password-123" }),
    });
    const loginJson = (await loginRes.json()) as { token: string };
    const hostsRes = await fetch(`${relayBaseUrl}/relay/hosts`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    const hostsJson = (await hostsRes.json()) as {
      hosts: Array<{ hostId: string; proxyBaseUrl: string; e2eePublicKey: string | null }>;
    };
    const host = hostsJson.hosts[0]!;
    expect(host.e2eePublicKey).toBe(state.e2eePublicKey);

    // Derive shared key on mobile side
    const mobilePair = await generateE2eeKeyPair();
    const sharedKey = await deriveE2eeSharedKey(
      mobilePair.privateKey,
      host.e2eePublicKey!,
      host.hostId,
    );

    // Send encrypted RPC prompt
    const secretPrompt = "top-secret-prompt-内容-42";
    const reqEnv = await encryptE2eeJson(
      sharedKey,
      mobilePair.publicKey,
      {
        method: "POST",
        path: "/api/sessions/s1/prompt",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: secretPrompt }),
      },
      `req:${host.hostId}`,
    );
    expect(JSON.stringify(reqEnv)).not.toContain(secretPrompt);

    const rpcRes = await fetch(`${host.proxyBaseUrl}/api/e2ee/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loginJson.token}`,
        "Content-Type": "application/json",
        "X-AGY-E2EE": "1",
      },
      body: JSON.stringify(reqEnv),
    });
    expect(rpcRes.status).toBe(200);
    const rawReply = await rpcRes.text();
    expect(rawReply).not.toContain(secretPrompt);

    const replyEnv = JSON.parse(rawReply) as unknown;
    expect(isE2eeEnvelope(replyEnv)).toBe(true);
    const decryptedReply = await decryptE2eeJson<E2eeRpcResponsePayload>(
      sharedKey,
      replyEnv as never,
      `res:${host.hostId}`,
    );
    expect(decryptedReply.status).toBe(200);
    expect(JSON.parse(decryptedReply.body)).toEqual({ ok: true, echo: secretPrompt });
    expect(receivedPrompts).toEqual([secretPrompt]);

    // Enforce requireE2ee: plaintext REST rejected with 426, E2EE still succeeds
    client.setRequireE2ee(true);
    const plainRes = await fetch(`${host.proxyBaseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    expect(plainRes.status).toBe(426);

    // Issue SSE handshake ticket (transport-level auth handshake) then open encrypted SSE stream
    const tktRes = await fetch(`${host.proxyBaseUrl}/api/events/ticket`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loginJson.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(tktRes.status).toBe(200);
    const ticket = ((await tktRes.json()) as { ticket: string }).ticket;

    const sseRes = await fetch(
      `${host.proxyBaseUrl}/api/events?ticket=${encodeURIComponent(ticket)}&e2eePub=${encodeURIComponent(mobilePair.publicKey)}`,
    );
    expect(sseRes.status).toBe(200);
    const sseRaw = await sseRes.text();
    expect(sseRaw).toContain("event: e2ee");
    expect(sseRaw).not.toContain("绝密流式输出");

    const dataMatch = /event: e2ee\ndata: (\{[^\n]+\})/.exec(sseRaw);
    expect(dataMatch?.[1]).toBeTruthy();
    const ssePlain = await decryptE2eeText(
      sharedKey,
      JSON.parse(dataMatch![1]!) as never,
      `sse:${host.hostId}`,
    );
    expect(ssePlain).toContain("绝密流式输出");

    // Rotating host E2EE key pair updates relay metadata in place without tearing down the tunnel
    const rotatedState = await client.rotateE2eeKeyPair();
    expect(rotatedState.e2eePublicKey).toBeTruthy();
    expect(rotatedState.e2eePublicKey).not.toBe(host.e2eePublicKey);

    const deadline = Date.now() + 2000;
    let rotatedSeen = false;
    while (Date.now() < deadline) {
      const r = await fetch(`${relayBaseUrl}/relay/hosts`, {
        headers: { Authorization: `Bearer ${loginJson.token}` },
      });
      const j = (await r.json()) as {
        hosts: Array<{ hostId: string; e2eePublicKey: string | null }>;
      };
      if (
        j.hosts.some(
          (h) => h.hostId === host.hostId && h.e2eePublicKey === rotatedState.e2eePublicKey,
        )
      ) {
        rotatedSeen = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(rotatedSeen).toBe(true);

    const rotatedSharedKey = await deriveE2eeSharedKey(
      mobilePair.privateKey,
      rotatedState.e2eePublicKey!,
      host.hostId,
    );
    const reqEnv2 = await encryptE2eeJson(
      rotatedSharedKey,
      mobilePair.publicKey,
      {
        method: "POST",
        path: "/api/sessions/s1/prompt",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "post-rotation-prompt" }),
      },
      `req:${host.hostId}`,
    );
    const rpcRes2 = await fetch(`${host.proxyBaseUrl}/api/e2ee/rpc`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loginJson.token}`,
        "Content-Type": "application/json",
        "X-AGY-E2EE": "1",
      },
      body: JSON.stringify(reqEnv2),
    });
    expect(rpcRes2.status).toBe(200);
    expect(receivedPrompts).toContain("post-rotation-prompt");
  });
});
