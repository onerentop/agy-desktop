import crypto from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { NetworkProxyConfig, S3SyncConfig } from "@agy-desktop/shared";
import { getActiveNetworkProxy, shouldBypassProxy } from "./networkProxy.ts";

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function uriEncodeSegment(seg: string): string {
  return encodeURIComponent(seg).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalizePath(pathname: string): string {
  return pathname
    .split("/")
    .map((seg) => uriEncodeSegment(decodeURIComponent(seg)))
    .join("/");
}

function canonicalizeQuery(searchParams: URLSearchParams): string {
  // AWS SigV4 requires strict UTF-8 / ASCII code-point ordering (not localeCompare)
  const entries = [...searchParams.entries()].sort(([aK, aV], [bK, bV]) => {
    if (aK !== bK) return aK < bK ? -1 : 1;
    if (aV !== bV) return aV < bV ? -1 : 1;
    return 0;
  });
  return entries.map(([k, v]) => `${uriEncodeSegment(k)}=${uriEncodeSegment(v)}`).join("&");
}

export function formatAmzDate(date = new Date()): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

export interface SignS3RequestInput {
  method: "GET" | "PUT" | "HEAD" | "DELETE";
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  body?: string | Buffer;
  contentType?: string;
  date?: Date;
}

/**
 * Pure Node AWS Signature Version 4 (HMAC-SHA256) request signer for S3-compatible object storage
 * (AWS S3, Cloudflare R2, MinIO, Aliyun OSS).
 */
export function signS3Request(input: SignS3RequestInput): Record<string, string> {
  const parsed = new URL(input.url);
  const { amzDate, dateStamp } = formatAmzDate(input.date);
  const payloadHash = sha256Hex(input.body ?? "");
  const region = input.region.trim() || "us-east-1";
  const service = "s3";

  const canonicalHeadersMap: Record<string, string> = {
    host: parsed.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (input.contentType) {
    canonicalHeadersMap["content-type"] = input.contentType;
  }

  const sortedHeaderKeys = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${(canonicalHeadersMap[k] ?? "").trim()}\n`)
    .join("");
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalizePath(parsed.pathname || "/"),
    canonicalizeQuery(parsed.searchParams),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = crypto
    .createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const out: Record<string, string> = {
    Authorization: authorization,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
  };
  if (input.contentType) {
    out["Content-Type"] = input.contentType;
  }
  return out;
}

const S3_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
export const MAX_S3_VAULT_RESPONSE_BYTES = 10 * 1024 * 1024;
const S3_REQUEST_TIMEOUT_MS = 30_000;

function isBlockedS3Ipv4Bytes(a: number, b: number, c: number, d: number): boolean {
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    !Number.isInteger(c) ||
    !Number.isInteger(d) ||
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function expandS3Ipv6ToWords(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0]?.toLowerCase() ?? "";
  if (!ip) return null;
  let working = ip;
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const v4Part = working.slice(lastColon + 1);
    const octets = v4Part.split(".").map((n) => Number.parseInt(n, 10));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    working = `${working.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = working.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter((s) => s.length > 0) : [];
  const right =
    halves.length === 2 && halves[1] ? halves[1].split(":").filter((s) => s.length > 0) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;
  const words: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    words.push(Number.parseInt(part, 16));
  }
  return words;
}

export function isBlockedS3IpAddress(rawIp: string): boolean {
  const cleaned =
    rawIp
      .trim()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4) return true;
    return isBlockedS3Ipv4Bytes(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
  }
  if (ipVersion === 6) {
    const words = expandS3Ipv6ToWords(cleaned);
    if (!words) return true;
    if (words.slice(0, 6).every((w) => w === 0)) return true; // ::/96, ::, ::1
    const isIpv4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      const w6 = words[6]!;
      const w7 = words[7]!;
      return isBlockedS3Ipv4Bytes(w6 >> 8, w6 & 0xff, w7 >> 8, w7 & 0xff);
    }
    const isNat64 =
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      words[5] === 0;
    if (isNat64) return true; // 64:ff9b::/96
    const first = words[0]!;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8
    if (first === 0x2002) return true; // 2002::/16
    if (first === 0x2001 && words[1] === 0x0000) return true; // 2001:0000::/32
    return false;
  }
  return true;
}

export interface PinnedS3EndpointTarget {
  url: URL;
  pinnedAddress?: string;
  pinnedFamily?: 4 | 6;
}

/**
 * Validates an S3 request URL against SSRF when `allowInsecure` is false:
 * enforces https:, blocks localhost/.local and private/loopback/metadata IPs,
 * and returns a validated DNS-pinned IP to prevent rebinding TOCTOU.
 */
export async function assertSafeS3EndpointUrl(
  rawUrl: string,
  allowInsecure = false,
): Promise<PinnedS3EndpointTarget> {
  const parsed = new URL(rawUrl);
  if (allowInsecure) {
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("S3 endpoint must use http:// or https://");
    }
    return { url: parsed };
  }
  if (parsed.protocol !== "https:") {
    throw new Error("S3 endpoint must use https:// when allowInsecure is disabled.");
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new Error("S3 endpoint URL missing hostname.");
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("S3 endpoint host is not allowed (private/local host blocked).");
  }
  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedS3IpAddress(hostname)) {
      throw new Error("S3 endpoint targets a blocked private, loopback, or metadata IP address.");
    }
    return {
      url: parsed,
      pinnedAddress: hostname,
      pinnedFamily: literalFamily === 6 ? 6 : 4,
    };
  }
  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error("S3 endpoint hostname did not resolve.");
  }
  for (const rec of records) {
    if (isBlockedS3IpAddress(rec.address)) {
      throw new Error(
        "S3 endpoint resolved to a blocked private, loopback, or metadata IP address.",
      );
    }
  }
  const pinned = records[0]!;
  return {
    url: parsed,
    pinnedAddress: pinned.address,
    pinnedFamily: pinned.family === 6 ? 6 : 4,
  };
}

function resolveActiveHttpProxy(
  targetHost: string,
  proxyOverride?: NetworkProxyConfig,
): URL | null {
  const proxy = proxyOverride ?? getActiveNetworkProxy();
  if (proxy.mode !== "custom") return null;
  const trimmed = proxy.url.trim();
  if (!trimmed) return null;
  if (shouldBypassProxy(targetHost, proxy.bypass)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function buildProxyAuthorizationHeader(proxyUrl: URL): string | undefined {
  if (!proxyUrl.username && !proxyUrl.password) return undefined;
  const username = decodeURIComponent(proxyUrl.username);
  const password = decodeURIComponent(proxyUrl.password);
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

export function executePinnedS3Request(input: {
  target: PinnedS3EndpointTarget;
  method: "HEAD" | "GET" | "PUT";
  headers: Record<string, string>;
  body?: string;
  maxResponseBytes?: number;
  proxy?: NetworkProxyConfig;
}): Promise<{ status: number; statusText: string; body: string }> {
  const {
    target,
    method,
    headers,
    body,
    maxResponseBytes = MAX_S3_VAULT_RESPONSE_BYTES,
    proxy,
  } = input;
  const bodyBuf = body !== undefined ? Buffer.from(body, "utf8") : undefined;
  const cleanHost = target.url.hostname.replace(/^\[|\]$/g, "");
  const isHttps = target.url.protocol === "https:";
  const targetPort = target.url.port ? Number(target.url.port) : isHttps ? 443 : 80;
  const reqHeaders: Record<string, string> = {
    ...headers,
    host: target.url.host,
  };
  if (bodyBuf !== undefined) {
    reqHeaders["content-length"] = String(bodyBuf.length);
  }

  const proxyUrl = resolveActiveHttpProxy(cleanHost, proxy);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishOk = (status: number, statusText: string, respBody: string) => {
      if (!settled) {
        settled = true;
        resolve({ status, statusText, body: respBody });
      }
    };
    const finishErr = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const createResponseHandler =
      (activeReq: http.ClientRequest) => (res: http.IncomingMessage) => {
        const status = res.statusCode ?? 0;
        const statusText = res.statusMessage ?? "";

        // Never follow redirects or drain potentially huge bodies on 3xx/HEAD
        if (method === "HEAD" || (status >= 300 && status < 400)) {
          res.resume();
          finishOk(status, statusText, "");
          return;
        }

        const contentLengthHeader = res.headers["content-length"];
        const declaredRaw = Array.isArray(contentLengthHeader)
          ? contentLengthHeader[0]
          : contentLengthHeader;
        if (declaredRaw) {
          const declared = Number(declaredRaw);
          if (Number.isFinite(declared) && declared > maxResponseBytes) {
            activeReq.destroy();
            res.resume();
            finishErr(
              new Error(`S3 response exceeds maximum allowed size of ${maxResponseBytes} bytes.`),
            );
            return;
          }
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let aborted = false;
        res.on("data", (chunk: Buffer) => {
          if (aborted) return;
          total += chunk.length;
          if (total > maxResponseBytes) {
            aborted = true;
            activeReq.destroy();
            finishErr(
              new Error(`S3 response exceeds maximum allowed size of ${maxResponseBytes} bytes.`),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (!aborted) {
            finishOk(status, statusText, Buffer.concat(chunks).toString("utf8"));
          }
        });
        res.on("error", (err) => {
          if (!aborted) {
            finishErr(err instanceof Error ? err : new Error(String(err)));
          }
        });
      };

    if (proxyUrl) {
      const proxyIsHttps = proxyUrl.protocol === "https:";
      const proxyHost = proxyUrl.hostname.replace(/^\[|\]$/g, "");
      const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : proxyIsHttps ? 443 : 80;
      const proxyAuth = buildProxyAuthorizationHeader(proxyUrl);

      if (!isHttps) {
        const proxiedHeaders: Record<string, string> = {
          ...reqHeaders,
          ...(proxyAuth ? { "Proxy-Authorization": proxyAuth } : {}),
        };
        const proxyReqOpts: http.RequestOptions = {
          protocol: proxyUrl.protocol,
          hostname: proxyHost,
          port: proxyPort,
          path: target.url.toString(),
          method,
          headers: proxiedHeaders,
          timeout: S3_REQUEST_TIMEOUT_MS,
        };
        const req = proxyIsHttps ? https.request(proxyReqOpts) : http.request(proxyReqOpts);
        req.on("response", createResponseHandler(req));
        req.on("timeout", () => {
          req.destroy(new Error("S3 request timed out"));
        });
        req.on("error", (err) => {
          finishErr(err instanceof Error ? err : new Error(String(err)));
        });
        if (bodyBuf !== undefined) {
          req.write(bodyBuf);
        }
        req.end();
        return;
      }

      // HTTPS target over HTTP/HTTPS proxy via CONNECT tunnel
      const connectAuthority = cleanHost.includes(":")
        ? `[${cleanHost}]:${targetPort}`
        : `${cleanHost}:${targetPort}`;
      const connectHeaders: Record<string, string> = {
        Host: connectAuthority,
        ...(proxyAuth ? { "Proxy-Authorization": proxyAuth } : {}),
      };
      const connectOpts: http.RequestOptions = {
        protocol: proxyUrl.protocol,
        hostname: proxyHost,
        port: proxyPort,
        method: "CONNECT",
        path: connectAuthority,
        headers: connectHeaders,
        timeout: S3_REQUEST_TIMEOUT_MS,
      };
      let tunnelSocket: net.Socket | null = null;
      const connectReq = proxyIsHttps ? https.request(connectOpts) : http.request(connectOpts);

      connectReq.on("timeout", () => {
        tunnelSocket?.destroy();
        connectReq.destroy(new Error("S3 proxy CONNECT timed out"));
      });
      connectReq.on("error", (err) => {
        tunnelSocket?.destroy();
        finishErr(err instanceof Error ? err : new Error(String(err)));
      });
      connectReq.on("connect", (proxyRes, socket) => {
        tunnelSocket = socket;
        connectReq.setTimeout(0);
        if (settled) {
          socket.destroy();
          return;
        }
        if (proxyRes.statusCode !== 200) {
          socket.destroy();
          finishErr(
            new Error(
              `S3 proxy CONNECT failed (HTTP ${proxyRes.statusCode ?? 0} ${proxyRes.statusMessage ?? ""}).`,
            ),
          );
          return;
        }

        const servername = net.isIP(cleanHost) === 0 ? cleanHost : undefined;
        // Omit `agent` so Node's ClientRequest invokes `createConnection` directly
        // instead of instantiating an https.Agent (which ignores `createConnection`).
        const req = https.request({
          protocol: "https:",
          hostname: cleanHost,
          port: targetPort,
          path: `${target.url.pathname || "/"}${target.url.search || ""}`,
          method,
          headers: reqHeaders,
          timeout: S3_REQUEST_TIMEOUT_MS,
          createConnection: () =>
            tls.connect({
              socket,
              ...(servername ? { servername } : {}),
            }),
        });

        req.on("response", createResponseHandler(req));
        req.on("timeout", () => {
          socket.destroy();
          req.destroy(new Error("S3 request timed out"));
        });
        req.on("error", (err) => {
          socket.destroy();
          finishErr(err instanceof Error ? err : new Error(String(err)));
        });
        if (bodyBuf !== undefined) {
          req.write(bodyBuf);
        }
        req.end();
      });
      connectReq.end();
      return;
    }

    const pinnedLookup: http.RequestOptions["lookup"] = target.pinnedAddress
      ? (_hostname, options, callback) => {
          const family = target.pinnedFamily ?? 4;
          if (typeof options === "object" && options?.all) {
            callback(null, [{ address: target.pinnedAddress!, family }]);
          } else {
            callback(null, target.pinnedAddress!, family);
          }
        }
      : undefined;

    const commonOpts = {
      protocol: target.url.protocol,
      hostname: target.url.hostname,
      port: targetPort,
      path: `${target.url.pathname || "/"}${target.url.search || ""}`,
      method,
      headers: reqHeaders,
      timeout: S3_REQUEST_TIMEOUT_MS,
      ...(pinnedLookup ? { lookup: pinnedLookup } : {}),
    };

    const req = isHttps
      ? https.request({
          ...commonOpts,
          servername: net.isIP(cleanHost) === 0 ? target.url.hostname : undefined,
        })
      : http.request(commonOpts);

    req.on("response", createResponseHandler(req));
    req.on("timeout", () => {
      req.destroy(new Error("S3 request timed out"));
    });
    req.on("error", (err) => {
      finishErr(err instanceof Error ? err : new Error(String(err)));
    });
    if (bodyBuf !== undefined) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

export function buildS3ObjectUrl(
  cfg: S3SyncConfig,
  objectKey?: string,
  allowInsecure = false,
): string {
  const endpointRaw = cfg.endpoint.trim();
  const bucket = cfg.bucket.trim();
  if (!endpointRaw) throw new Error("S3 endpoint URL is required.");
  if (!bucket) throw new Error("S3 bucket name is required.");
  if (!S3_BUCKET_NAME_RE.test(bucket)) {
    throw new Error(
      "Invalid S3 bucket name: must be 3-63 lowercase letters, digits, dots, or hyphens, starting and ending with a letter or digit.",
    );
  }

  const parsed = new URL(endpointRaw);
  if (parsed.protocol !== "https:" && !(allowInsecure && parsed.protocol === "http:")) {
    throw new Error(
      "S3 endpoint must use https:// (enable 'Allow Insecure Endpoints' in Network settings only for local HTTP MinIO).",
    );
  }

  // Strip any embedded credentials, query string, or fragment from endpoint URL
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";

  const cleanKey = (objectKey ?? "").replace(/^\/+/, "");
  const basePath = parsed.pathname.replace(/\/+$/, "");

  if (cfg.forcePathStyle) {
    parsed.pathname = cleanKey
      ? `${basePath}/${encodeURIComponent(bucket)}/${cleanKey.split("/").map(encodeURIComponent).join("/")}`
      : `${basePath}/${encodeURIComponent(bucket)}`;
  } else {
    parsed.hostname = `${bucket}.${parsed.hostname}`;
    parsed.pathname = cleanKey
      ? `${basePath}/${cleanKey.split("/").map(encodeURIComponent).join("/")}`
      : `${basePath}/`;
  }

  return parsed.toString();
}

export function buildVaultObjectKey(prefix: string): string {
  const cleaned = prefix.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  return cleaned ? `${cleaned}/agy-desktop.agyvault` : "agy-desktop.agyvault";
}

export async function testS3Connection(
  cfg: S3SyncConfig,
  secretAccessKey: string,
  allowInsecure = false,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const started = Date.now();
  try {
    if (!cfg.accessKeyId.trim() || !secretAccessKey.trim()) {
      throw new Error("S3 Access Key ID and Secret Access Key are required.");
    }
    const url = buildS3ObjectUrl(cfg, undefined, allowInsecure);
    const target = await assertSafeS3EndpointUrl(url, allowInsecure);
    const headers = signS3Request({
      method: "HEAD",
      url,
      region: cfg.region,
      accessKeyId: cfg.accessKeyId.trim(),
      secretAccessKey: secretAccessKey.trim(),
    });
    const res = await executePinnedS3Request({
      target,
      method: "HEAD",
      headers,
    });
    const latencyMs = Date.now() - started;
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        latencyMs,
        message: `S3 endpoint attempted redirect (HTTP ${res.status}), which is blocked for security.`,
      };
    }
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, latencyMs, message: `S3 bucket reachable (HTTP ${res.status})` };
    }
    if (res.status === 404) {
      return {
        ok: false,
        latencyMs,
        message: "S3 bucket not found (HTTP 404). Check bucket name and endpoint.",
      };
    }
    return {
      ok: false,
      latencyMs,
      message: `S3 returned HTTP ${res.status} ${res.statusText}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function pushVaultToS3(
  cfg: S3SyncConfig,
  secretAccessKey: string,
  vaultJson: string,
  allowInsecure = false,
): Promise<{ ok: boolean; objectKey: string; message: string }> {
  if (!cfg.accessKeyId.trim() || !secretAccessKey.trim()) {
    throw new Error("S3 Access Key ID and Secret Access Key are required.");
  }
  const objectKey = buildVaultObjectKey(cfg.prefix);
  const url = buildS3ObjectUrl(cfg, objectKey, allowInsecure);
  const target = await assertSafeS3EndpointUrl(url, allowInsecure);
  const headers = signS3Request({
    method: "PUT",
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId.trim(),
    secretAccessKey: secretAccessKey.trim(),
    body: vaultJson,
    contentType: "application/json",
  });
  const res = await executePinnedS3Request({
    target,
    method: "PUT",
    headers,
    body: vaultJson,
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(
      `S3 PUT blocked redirect response (HTTP ${res.status}) to prevent SSRF or protocol downgrade.`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`S3 PUT failed (HTTP ${res.status}): ${res.body.slice(0, 240)}`);
  }
  return {
    ok: true,
    objectKey,
    message: `Uploaded encrypted vault to ${objectKey}`,
  };
}

export async function pullVaultFromS3(
  cfg: S3SyncConfig,
  secretAccessKey: string,
  allowInsecure = false,
): Promise<string> {
  if (!cfg.accessKeyId.trim() || !secretAccessKey.trim()) {
    throw new Error("S3 Access Key ID and Secret Access Key are required.");
  }
  const objectKey = buildVaultObjectKey(cfg.prefix);
  const url = buildS3ObjectUrl(cfg, objectKey, allowInsecure);
  const target = await assertSafeS3EndpointUrl(url, allowInsecure);
  const headers = signS3Request({
    method: "GET",
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId.trim(),
    secretAccessKey: secretAccessKey.trim(),
  });
  const res = await executePinnedS3Request({
    target,
    method: "GET",
    headers,
    maxResponseBytes: MAX_S3_VAULT_RESPONSE_BYTES,
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(
      `S3 GET blocked redirect response (HTTP ${res.status}) to prevent SSRF or protocol downgrade.`,
    );
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`S3 GET failed (HTTP ${res.status}): ${res.body.slice(0, 240)}`);
  }
  return res.body;
}
