import http from "node:http";
import type { AddressInfo } from "node:net";
import type { S3SyncConfig } from "@agy-desktop/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyElectronProxy,
  getActiveNetworkProxy,
  setActiveNetworkProxyForTest,
  shouldBypassProxy,
} from "../src/networkProxy.ts";
import {
  executePinnedS3Request,
  pullVaultFromS3,
  signS3Request,
  testS3Connection,
} from "../src/s3SigV4.ts";

function makeS3Config(endpoint: string): S3SyncConfig {
  return {
    enabled: true,
    endpoint,
    region: "us-east-1",
    bucket: "my-vault-bucket",
    prefix: "sync",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    forcePathStyle: true,
    autoSyncOnChange: false,
  };
}

describe("networkProxy & S3 SigV4 proxy support", () => {
  const activeServers: http.Server[] = [];

  afterEach(async () => {
    setActiveNetworkProxyForTest({ mode: "system", url: "", bypass: "" });
    while (activeServers.length > 0) {
      const srv = activeServers.pop();
      if (srv) {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    }
  });

  it("evaluates shouldBypassProxy with default loopback hosts, comma/semicolon lists, and wildcards", () => {
    expect(shouldBypassProxy("localhost")).toBe(true);
    expect(shouldBypassProxy("127.0.0.1")).toBe(true);
    expect(shouldBypassProxy("::1")).toBe(true);
    expect(shouldBypassProxy("[::1]")).toBe(true);
    expect(shouldBypassProxy("s3.amazonaws.com")).toBe(false);

    const rules = "*.internal.corp; .example.org, exact.host.io";
    expect(shouldBypassProxy("api.internal.corp", rules)).toBe(true);
    expect(shouldBypassProxy("deep.api.internal.corp", rules)).toBe(true);
    expect(shouldBypassProxy("internal.corp", rules)).toBe(false);
    expect(shouldBypassProxy("example.org", rules)).toBe(true);
    expect(shouldBypassProxy("s3.example.org", rules)).toBe(true);
    expect(shouldBypassProxy("notexample.org", rules)).toBe(false);
    expect(shouldBypassProxy("exact.host.io", rules)).toBe(true);
    expect(shouldBypassProxy("other.host.io", rules)).toBe(false);
  });

  it("syncs activeNetworkProxy on applyElectronProxy", async () => {
    await applyElectronProxy({
      mode: "custom",
      url: "http://127.0.0.1:8888",
      bypass: "*.corp.local",
    });
    expect(getActiveNetworkProxy()).toEqual({
      mode: "custom",
      url: "http://127.0.0.1:8888",
      bypass: "*.corp.local",
    });
  });

  it("routes HTTP S3 requests through custom proxy with full URL, Host, and Proxy-Authorization", async () => {
    const seenRequests: Array<{
      method: string | undefined;
      url: string | undefined;
      host: string | undefined;
      proxyAuth: string | undefined;
      auth: string | undefined;
    }> = [];

    const proxyServer = http.createServer((req, res) => {
      seenRequests.push({
        method: req.method,
        url: req.url,
        host: req.headers.host,
        proxyAuth: req.headers["proxy-authorization"],
        auth: req.headers.authorization,
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, via: "mock-proxy" }));
    });
    activeServers.push(proxyServer);
    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxyServer.address() as AddressInfo).port;

    setActiveNetworkProxyForTest({
      mode: "custom",
      url: `http://alice:s3cr3t@127.0.0.1:${proxyPort}`,
      bypass: "",
    });

    const cfg = makeS3Config("http://s3.mock.test:9000");
    const body = await pullVaultFromS3(cfg, "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", true);

    expect(JSON.parse(body)).toEqual({ ok: true, via: "mock-proxy" });
    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]?.method).toBe("GET");
    expect(seenRequests[0]?.url).toBe(
      "http://s3.mock.test:9000/my-vault-bucket/sync/agy-desktop.agyvault",
    );
    expect(seenRequests[0]?.host).toBe("s3.mock.test:9000");
    expect(seenRequests[0]?.proxyAuth).toBe(
      `Basic ${Buffer.from("alice:s3cr3t", "utf8").toString("base64")}`,
    );
    expect(seenRequests[0]?.auth).toMatch(/^AWS4-HMAC-SHA256 /);
  });

  it("establishes CONNECT tunnel with Proxy-Authorization and initiates TLS handshake for HTTPS targets", async () => {
    const connectEvents: Array<{
      url: string | undefined;
      proxyAuth: string | undefined;
      receivedTlsClientHello: boolean;
    }> = [];

    const proxyServer = http.createServer((_req, res) => {
      res.writeHead(400);
      res.end("Expected CONNECT");
    });

    proxyServer.on("connect", (req, clientSocket) => {
      const record = {
        url: req.url,
        proxyAuth: req.headers["proxy-authorization"],
        receivedTlsClientHello: false,
      };
      connectEvents.push(record);

      if (
        req.headers["proxy-authorization"] !== `Basic ${Buffer.from("bob:pw").toString("base64")}`
      ) {
        clientSocket.write("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        clientSocket.destroy();
        return;
      }

      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      clientSocket.once("data", (chunk: Buffer) => {
        // TLS Record Layer: ContentType=Handshake (0x16), LegacyVersion=0x03 0x01..0x03
        if (chunk.length >= 2 && chunk[0] === 0x16 && chunk[1] === 0x03) {
          record.receivedTlsClientHello = true;
        }
        // Close after confirming TLS ClientHello arrived over the tunnel
        clientSocket.destroy();
      });
    });

    activeServers.push(proxyServer);
    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxyServer.address() as AddressInfo).port;

    const targetUrl = new URL(
      "https://s3.mock.test:9443/my-vault-bucket/sync/agy-desktop.agyvault",
    );
    const headers = signS3Request({
      method: "GET",
      url: targetUrl.toString(),
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    });

    // 1. Valid credentials -> proxy receives CONNECT, returns 200, and receives TLS ClientHello bytes
    await expect(
      executePinnedS3Request({
        target: { url: targetUrl },
        method: "GET",
        headers,
        proxy: {
          mode: "custom",
          url: `http://bob:pw@127.0.0.1:${proxyPort}`,
          bypass: "",
        },
      }),
    ).rejects.toThrow();

    expect(connectEvents).toHaveLength(1);
    expect(connectEvents[0]?.url).toBe("s3.mock.test:9443");
    expect(connectEvents[0]?.proxyAuth).toBe(`Basic ${Buffer.from("bob:pw").toString("base64")}`);
    expect(connectEvents[0]?.receivedTlsClientHello).toBe(true);

    // 2. Proxy rejects CONNECT with 407 -> fails cleanly with status code
    await expect(
      executePinnedS3Request({
        target: { url: targetUrl },
        method: "GET",
        headers,
        proxy: {
          mode: "custom",
          url: `http://wrong:creds@127.0.0.1:${proxyPort}`,
          bypass: "",
        },
      }),
    ).rejects.toThrow(/S3 proxy CONNECT failed \(HTTP 407/i);
  });

  it("connects directly when target host matches bypass rules instead of routing through proxy", async () => {
    let proxyHitCount = 0;
    const proxyServer = http.createServer((_req, res) => {
      proxyHitCount += 1;
      res.writeHead(500);
      res.end("Should not hit proxy");
    });
    activeServers.push(proxyServer);
    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxyServer.address() as AddressInfo).port;

    let directHitCount = 0;
    const directS3Server = http.createServer((_req, res) => {
      directHitCount += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ direct: true }));
    });
    activeServers.push(directS3Server);
    await new Promise<void>((resolve) => directS3Server.listen(0, "127.0.0.1", resolve));
    const directPort = (directS3Server.address() as AddressInfo).port;

    // Case A: Default loopback bypass (127.0.0.1)
    setActiveNetworkProxyForTest({
      mode: "custom",
      url: `http://127.0.0.1:${proxyPort}`,
      bypass: "",
    });

    const cfg = makeS3Config(`http://127.0.0.1:${directPort}`);
    const bodyLoopback = await pullVaultFromS3(
      cfg,
      "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      true,
    );
    expect(JSON.parse(bodyLoopback)).toEqual({ direct: true });
    expect(directHitCount).toBe(1);
    expect(proxyHitCount).toBe(0);

    // Case B: Custom wildcard bypass (*.bypass.test) with pinned loopback lookup
    const bypassUrl = new URL(
      `http://s3.bypass.test:${directPort}/my-vault-bucket/sync/agy-desktop.agyvault`,
    );
    const bypassRes = await executePinnedS3Request({
      target: {
        url: bypassUrl,
        pinnedAddress: "127.0.0.1",
        pinnedFamily: 4,
      },
      method: "GET",
      headers: signS3Request({
        method: "GET",
        url: bypassUrl.toString(),
        region: "us-east-1",
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      }),
      proxy: {
        mode: "custom",
        url: `http://127.0.0.1:${proxyPort}`,
        bypass: "*.bypass.test",
      },
    });
    expect(bypassRes.status).toBe(200);
    expect(JSON.parse(bypassRes.body)).toEqual({ direct: true });
    expect(directHitCount).toBe(2);
    expect(proxyHitCount).toBe(0);
  });

  it("still enforces SSRF protection even when custom proxy is active", async () => {
    let proxyHitCount = 0;
    const proxyServer = http.createServer((_req, res) => {
      proxyHitCount += 1;
      res.writeHead(200);
      res.end("unexpected");
    });
    proxyServer.on("connect", (_req, socket) => {
      proxyHitCount += 1;
      socket.destroy();
    });
    activeServers.push(proxyServer);
    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const proxyPort = (proxyServer.address() as AddressInfo).port;

    setActiveNetworkProxyForTest({
      mode: "custom",
      url: `http://127.0.0.1:${proxyPort}`,
      bypass: "",
    });

    const blockedEndpoints = [
      "https://169.254.169.254",
      "https://127.0.0.1:9000",
      "https://localhost:9000",
      "http://s3.mock.test:9000",
    ];

    for (const endpoint of blockedEndpoints) {
      const result = await testS3Connection(
        makeS3Config(endpoint),
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        false,
      );
      expect(result.ok).toBe(false);
    }

    expect(proxyHitCount).toBe(0);
  });
});
