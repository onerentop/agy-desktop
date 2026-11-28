import crypto from "node:crypto";
import type { S3SyncConfig } from "@agy-desktop/shared";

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

async function readResponseTextWithLimit(res: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = res.headers?.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`S3 response exceeds maximum allowed size of ${maxBytes} bytes.`);
    }
  }

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`S3 response exceeds maximum allowed size of ${maxBytes} bytes.`);
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(
      chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)),
    ).toString("utf8");
  }

  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`S3 response exceeds maximum allowed size of ${maxBytes} bytes.`);
  }
  return text;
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
    const headers = signS3Request({
      method: "HEAD",
      url,
      region: cfg.region,
      accessKeyId: cfg.accessKeyId.trim(),
      secretAccessKey: secretAccessKey.trim(),
    });
    const res = await fetch(url, {
      method: "HEAD",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    const latencyMs = Date.now() - started;
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        latencyMs,
        message: `S3 endpoint attempted redirect (HTTP ${res.status}), which is blocked for security.`,
      };
    }
    if (res.ok) {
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
  const headers = signS3Request({
    method: "PUT",
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId.trim(),
    secretAccessKey: secretAccessKey.trim(),
    body: vaultJson,
    contentType: "application/json",
  });
  const res = await fetch(url, {
    method: "PUT",
    headers,
    body: vaultJson,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(
      `S3 PUT blocked redirect response (HTTP ${res.status}) to prevent SSRF or protocol downgrade.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`S3 PUT failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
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
  const headers = signS3Request({
    method: "GET",
    url,
    region: cfg.region,
    accessKeyId: cfg.accessKeyId.trim(),
    secretAccessKey: secretAccessKey.trim(),
  });
  const res = await fetch(url, {
    method: "GET",
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
    throw new Error(
      `S3 GET blocked redirect response (HTTP ${res.status}) to prevent SSRF or protocol downgrade.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`S3 GET failed (HTTP ${res.status}): ${body.slice(0, 240)}`);
  }
  return await readResponseTextWithLimit(res, MAX_S3_VAULT_RESPONSE_BYTES);
}
