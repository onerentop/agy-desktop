import http from "node:http";
import { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { RelayTunnelClient } from "../../server/src/relayClient.ts";
import { AgyRelayServer } from "../src/relayServer.ts";
import { SimpleWebSocket } from "../src/wsServer.ts";

describe("AGY Relay End-to-End Tunnel (Auth, Tenant Isolation, HTTP & SSE)", () => {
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

  it("authenticates users, enforces tenant isolation, proxies REST & SSE over WebSocket tunnel, and handles reconnects", async () => {
    const internalToken = "internal-local-bridge-secret";
    const issuedTickets = new Set<string>();
    const receivedPrompts: string[] = [];

    // 1. Start a real local backend simulating LanWebUiServer (HTTP + SSE)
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
        res.write('event: agy\ndata: {"type":"text_delta","delta":"你好世界"}\n\n');
        setTimeout(() => {
          if (!res.writableEnded) {
            res.write('event: agy\ndata: {"type":"turn_completed","status":"completed"}\n\n');
            res.end();
          }
        }, 40);
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/api/preview/proxy/5173/")) {
        const ticket = url.searchParams.get("ticket") ?? "";
        const authedByBearer = req.headers.authorization === `Bearer ${internalToken}`;
        const authedByTicket = Boolean(ticket && issuedTickets.has(ticket));
        if (!authedByBearer && !authedByTicket) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Unauthorized preview" }));
          return;
        }
        if (authedByTicket) {
          issuedTickets.delete(ticket);
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<html><body>Relay Preview OK: ${url.pathname}</body></html>`);
        return;
      }

      if (req.headers.authorization !== `Bearer ${internalToken}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Missing internal bridge token" }));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/status") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, label: "Cloud Relay", deviceId: "relay-cloud-bridge" }));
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
          res.end(JSON.stringify({ ok: true, turnId: "turn-e2e-1" }));
        });
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    });

    await new Promise<void>((resolve) => localBackend!.listen(0, "127.0.0.1", () => resolve()));
    const localAddr = localBackend.address();
    const localPort = typeof localAddr === "object" && localAddr ? localAddr.port : 0;

    // 2. Start real AgyRelayServer
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      allowRegistration: true,
      seedAdmin: { username: "alice", password: "alice-password-123" },
    });
    const relayAddr = await relay.start();
    const relayBase = `http://127.0.0.1:${relayAddr.port}`;

    // Health check
    const healthRes = await fetch(`${relayBase}/relay/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({ ok: true, service: "agy-relay" });

    // Register a second user (Bob) to verify strict tenant isolation
    const bobReg = await fetch(`${relayBase}/relay/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "bob", password: "bob-password-123" }),
    });
    expect(bobReg.status).toBe(201);
    const bobToken = ((await bobReg.json()) as { token: string }).token;

    // 3. Desktop RelayTunnelClient logs in as Alice and opens persistent WebSocket tunnel
    client = new RelayTunnelClient({
      stateFilePath: null,
      desktopVersion: "0.1.0",
      ensureLocalBackend: async () => ({ port: localPort, token: internalToken }),
    });

    const connectedState = await client.loginAndConnect({
      relayUrl: relayBase,
      username: "alice",
      password: "alice-password-123",
      hostName: "Alice Home PC",
    });
    expect(connectedState.status).toBe("connected");
    expect(connectedState.loggedIn).toBe(true);
    expect(connectedState.hostName).toBe("Alice Home PC");

    // 4. Mobile logs in as Alice and discovers online host
    const aliceLogin = await fetch(`${relayBase}/relay/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", password: "alice-password-123" }),
    });
    expect(aliceLogin.status).toBe(200);
    const aliceToken = ((await aliceLogin.json()) as { token: string }).token;

    const hostsRes = await fetch(`${relayBase}/relay/hosts`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(hostsRes.status).toBe(200);
    const { hosts } = (await hostsRes.json()) as {
      hosts: Array<{ hostId: string; name: string; online: boolean; proxyBaseUrl: string }>;
    };
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.online).toBe(true);
    expect(hosts[0]?.name).toBe("Alice Home PC");
    const proxyBaseUrl = hosts[0]!.proxyBaseUrl;

    // 5. Tenant isolation: Bob MUST be forbidden from accessing Alice's host
    const bobAttempt = await fetch(`${proxyBaseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(bobAttempt.status).toBe(403);

    // 6. Alice accesses REST GET & POST through tunnel
    const statusRes = await fetch(`${proxyBaseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({ ok: true, label: "Cloud Relay" });

    const promptRes = await fetch(`${proxyBaseUrl}/api/sessions/s1/prompt`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "检查公网直连状态" }),
    });
    expect(promptRes.status).toBe(200);
    expect(await promptRes.json()).toMatchObject({ ok: true, turnId: "turn-e2e-1" });
    expect(receivedPrompts).toEqual(["检查公网直连状态"]);

    // 7. Real SSE stream through tunnel via single-use ticket (no Authorization header on GET /api/events)
    const ticketRes = await fetch(`${proxyBaseUrl}/api/events/ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    expect(ticket).toBeTruthy();

    const sseRes = await fetch(`${proxyBaseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`);
    expect(sseRes.status).toBe(200);
    const sseBody = await sseRes.text();
    expect(sseBody).toContain("你好世界");
    expect(sseBody).toContain("turn_completed");

    // Reusing single-use ticket MUST be rejected with 401
    const replaySse = await fetch(
      `${proxyBaseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`,
    );
    expect(replaySse.status).toBe(401);

    // 7b. Preview proxy through Relay tunnel via single-use ?ticket= (no Authorization header)
    const previewTicketRes = await fetch(`${proxyBaseUrl}/api/events/ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(previewTicketRes.status).toBe(200);
    const { ticket: previewTicket } = (await previewTicketRes.json()) as { ticket: string };

    const previewProxyRes = await fetch(
      `${proxyBaseUrl}/api/preview/proxy/5173/hello?ticket=${encodeURIComponent(previewTicket)}`,
    );
    expect(previewProxyRes.status).toBe(200);
    expect(await previewProxyRes.text()).toContain(
      "Relay Preview OK: /api/preview/proxy/5173/hello",
    );

    // Reusing the same preview ticket MUST return 401
    const replayPreviewRes = await fetch(
      `${proxyBaseUrl}/api/preview/proxy/5173/hello?ticket=${encodeURIComponent(previewTicket)}`,
    );
    expect(replayPreviewRes.status).toBe(401);

    // Forged ticket on preview proxy MUST return 401
    const forgedPreviewRes = await fetch(
      `${proxyBaseUrl}/api/preview/proxy/5173/hello?ticket=invalid_ticket_xyz`,
    );
    expect(forgedPreviewRes.status).toBe(401);

    // 8. Disconnect returns 503; reconnect restores 200 immediately
    await client.disconnect();
    const offlineRes = await fetch(`${proxyBaseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(offlineRes.status).toBe(503);

    await client.connect();
    const recoveredRes = await fetch(`${proxyBaseUrl}/api/status`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(recoveredRes.status).toBe(200);
  });

  it("enforces trustProxy/allowedHosts origin validation, per-username rate limit, and rejects spoofed X-Forwarded headers", async () => {
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      trustProxy: false,
      allowRegistration: false,
      seedAdmin: { username: "admin", password: "correct-password-123" },
    });
    const addr = await relay.start();
    const relayBase = `http://127.0.0.1:${addr.port}`;

    // Log in with valid credentials
    const loginOk = await fetch(`${relayBase}/relay/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "correct-password-123" }),
    });
    expect(loginOk.status).toBe(200);
    const { token } = (await loginOk.json()) as { token: string };

    // When trustProxy=false, spoofed X-Forwarded-Host / X-Forwarded-Proto MUST be ignored
    const hostsRes = await fetch(`${relayBase}/relay/hosts`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Forwarded-Host": "evil.attacker.test",
        "X-Forwarded-Proto": "https",
      },
    });
    expect(hostsRes.status).toBe(200);
    expect(await hostsRes.json()).toEqual({ hosts: [] });

    // Spoofing rotating X-Forwarded-For MUST NOT bypass rate limit when trustProxy=false
    for (let i = 0; i < 20; i += 1) {
      const failRes = await fetch(`${relayBase}/relay/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `10.0.0.${i + 1}`,
        },
        body: JSON.stringify({ username: "admin", password: "wrong-password" }),
      });
      expect(failRes.status).toBe(401);
    }
    const blockedRes = await fetch(`${relayBase}/relay/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "10.0.0.99",
      },
      body: JSON.stringify({ username: "admin", password: "correct-password-123" }),
    });
    expect(blockedRes.status).toBe(429);

    // With trustProxy=true + allowedHosts, non-allowlisted X-Forwarded-Host MUST be rejected (400)
    await relay.stop();
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      trustProxy: true,
      allowedHosts: ["relay.example.com"],
      allowRegistration: false,
      seedAdmin: { username: "admin", password: "correct-password-123" },
    });
    const addr2 = await relay.start();
    const relayBase2 = `http://127.0.0.1:${addr2.port}`;
    const login2 = await fetch(`${relayBase2}/relay/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "correct-password-123" }),
    });
    const { token: token2 } = (await login2.json()) as { token: string };

    const evilHostRes = await fetch(`${relayBase2}/relay/hosts`, {
      headers: {
        Authorization: `Bearer ${token2}`,
        "X-Forwarded-Host": "evil.example.net",
      },
    });
    expect(evilHostRes.status).toBe(400);

    const allowedHostRes = await fetch(`${relayBase2}/relay/hosts`, {
      headers: {
        Authorization: `Bearer ${token2}`,
        "X-Forwarded-Host": "relay.example.com",
        "X-Forwarded-Proto": "https",
      },
    });
    expect(allowedHostRes.status).toBe(200);

    // With trustProxy=true, rotating spoofed leftmost X-Forwarded-For entries MUST NOT bypass IP rate limit
    // because the rightmost proxy-appended client IP is used.
    for (let i = 0; i < 20; i += 1) {
      const failRes = await fetch(`${relayBase2}/relay/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": `198.51.100.${i + 1}, 203.0.113.7`,
        },
        body: JSON.stringify({ username: `nonexistent_${i}`, password: "wrong-password" }),
      });
      expect(failRes.status).toBe(401);
    }
    const blockedRightmost = await fetch(`${relayBase2}/relay/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": "198.51.100.250, 203.0.113.7",
      },
      body: JSON.stringify({ username: "nonexistent_final", password: "wrong-password" }),
    });
    expect(blockedRightmost.status).toBe(429);
  });

  it("SimpleWebSocket rejects nested fragmented data frames with 1002 and reassembles multi-chunk frames", () => {
    const makeMaskedClientFrame = (fin: boolean, opcode: number, payload: Buffer): Buffer => {
      const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
      const header = Buffer.alloc(2);
      header[0] = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
      header[1] = 0x80 | payload.length;
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i += 1) {
        masked[i] = (payload[i] ?? 0) ^ (mask[i & 3] ?? 0);
      }
      return Buffer.concat([header, mask, masked]);
    };

    // 1. Multi-chunk reassembly without O(N^2) loss
    const sock1 = new Duplex({
      read() {},
      write(_c, _e, cb) {
        cb();
      },
    });
    const ws1 = new SimpleWebSocket(sock1);
    const messages: string[] = [];
    ws1.on("message", (m: string) => messages.push(m));

    const frame = makeMaskedClientFrame(true, 0x1, Buffer.from("hello-relay", "utf8"));
    for (let i = 0; i < frame.length; i += 2) {
      sock1.emit("data", frame.subarray(i, i + 2));
    }
    expect(messages).toEqual(["hello-relay"]);
    ws1.close();

    // 2. Nested fragmented data frame MUST close with 1002
    const sock2 = new Duplex({
      read() {},
      write(_c, _e, cb) {
        cb();
      },
    });
    const ws2 = new SimpleWebSocket(sock2);
    let closeCode = 0;
    ws2.on("close", (code: number) => {
      closeCode = code;
    });
    const frag1 = makeMaskedClientFrame(false, 0x1, Buffer.from("part1", "utf8"));
    const illegalNested = makeMaskedClientFrame(true, 0x1, Buffer.from("nested", "utf8"));
    sock2.emit("data", Buffer.concat([frag1, illegalNested]));
    expect(closeCode).toBe(1002);
    expect(ws2.isOpen).toBe(false);
  });

  it("enforces CORS Origin allowlist when allowedHosts is configured without wildcard", async () => {
    // 1. Non-empty allowedHosts without "*" restricts Access-Control-Allow-Origin by Origin hostname
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      allowedHosts: ["relay.example.com"],
    });
    const addr = await relay.start();
    const base = `http://127.0.0.1:${addr.port}`;

    const allowedRes = await fetch(`${base}/relay/health`, {
      headers: { Origin: "https://relay.example.com" },
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get("access-control-allow-origin")).toBe("https://relay.example.com");
    expect(allowedRes.headers.get("vary")).toBe("Origin");

    const allowedWithPortRes = await fetch(`${base}/relay/health`, {
      method: "OPTIONS",
      headers: { Origin: "https://RELAY.EXAMPLE.COM:8443" },
    });
    expect(allowedWithPortRes.status).toBe(204);
    expect(allowedWithPortRes.headers.get("access-control-allow-origin")).toBe(
      "https://RELAY.EXAMPLE.COM:8443",
    );

    const disallowedRes = await fetch(`${base}/relay/health`, {
      headers: { Origin: "https://evil.example.net" },
    });
    expect(disallowedRes.status).toBe(200);
    expect(disallowedRes.headers.get("access-control-allow-origin")).toBeNull();

    const suffixSpoofRes = await fetch(`${base}/relay/health`, {
      headers: { Origin: "https://relay.example.com.evil.net" },
    });
    expect(suffixSpoofRes.headers.get("access-control-allow-origin")).toBeNull();

    const malformedOriginRes = await fetch(`${base}/relay/health`, {
      headers: { Origin: "not-a-valid-url" },
    });
    expect(malformedOriginRes.headers.get("access-control-allow-origin")).toBeNull();

    const noOriginRes = await fetch(`${base}/relay/health`);
    expect(noOriginRes.headers.get("access-control-allow-origin")).toBeNull();

    // 2. Empty allowedHosts keeps legacy permissive CORS behavior
    await relay.stop();
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      allowedHosts: [],
    });
    const addrOpen = await relay.start();
    const baseOpen = `http://127.0.0.1:${addrOpen.port}`;

    const openOriginRes = await fetch(`${baseOpen}/relay/health`, {
      headers: { Origin: "https://any-client.example.org" },
    });
    expect(openOriginRes.headers.get("access-control-allow-origin")).toBe(
      "https://any-client.example.org",
    );

    const openNoOriginRes = await fetch(`${baseOpen}/relay/health`);
    expect(openNoOriginRes.headers.get("access-control-allow-origin")).toBe("*");

    // 3. allowedHosts containing "*" also preserves wildcard CORS compatibility
    await relay.stop();
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      allowedHosts: ["relay.example.com", "*"],
    });
    const addrWild = await relay.start();
    const baseWild = `http://127.0.0.1:${addrWild.port}`;

    const wildOriginRes = await fetch(`${baseWild}/relay/health`, {
      headers: { Origin: "https://another-client.example.org" },
    });
    expect(wildOriginRes.headers.get("access-control-allow-origin")).toBe(
      "https://another-client.example.org",
    );
  });

  it("enforces Origin allowlist on WebSocket upgrade while permitting native clients without Origin", async () => {
    relay = new AgyRelayServer({
      host: "127.0.0.1",
      port: 0,
      allowedHosts: ["relay.example.com"],
      seedAdmin: { username: "wsadmin", password: "ws-password-123" },
    });
    const addr = await relay.start();
    const base = `http://127.0.0.1:${addr.port}`;

    const loginRes = await fetch(`${base}/relay/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Connection: "close" },
      body: JSON.stringify({ username: "wsadmin", password: "ws-password-123" }),
    });
    expect(loginRes.status).toBe(200);
    const { token } = (await loginRes.json()) as { token: string };

    const attemptUpgrade = (origin?: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const headers: Record<string, string> = {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
          Authorization: `Bearer ${token}`,
        };
        if (origin !== undefined) {
          headers.Origin = origin;
        }
        const req = http.request({
          host: "127.0.0.1",
          port: addr.port,
          path: "/relay/agent/ws",
          agent: false,
          headers,
        });
        req.once("upgrade", (res, socket) => {
          const status = res.statusCode ?? 101;
          // Send masked RFC 6455 close frame (FIN=1, opcode=0x8, MASK=1, len=0) so server closes cleanly
          socket.resume();
          socket.end(Buffer.from([0x88, 0x80, 0x00, 0x00, 0x00, 0x00]));
          socket.once("close", () => resolve(status));
        });
        req.once("response", (res) => {
          const status = res.statusCode ?? 0;
          res.resume();
          res.socket?.destroy();
          resolve(status);
        });
        req.once("error", reject);
        req.end();
      });

    // Disallowed Origin must be rejected with 403 even with a valid Bearer token
    expect(await attemptUpgrade("https://evil.example.net")).toBe(403);
    expect(await attemptUpgrade("https://relay.example.com.evil.net")).toBe(403);

    // Allowed Origin succeeds with 101 Switching Protocols
    expect(await attemptUpgrade("https://relay.example.com")).toBe(101);

    // Native desktop WS clients without Origin header remain permitted
    expect(await attemptUpgrade(undefined)).toBe(101);
  });
});
