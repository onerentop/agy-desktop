import crypto from "node:crypto";
import dns from "node:dns";
import https from "node:https";
import net from "node:net";

export function timingSafeEqualToken(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function isBlockedIpv4Bytes(a: number, b: number, c: number, d: number): boolean {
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
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / shared address space)
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function expandIpv6ToWords(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0]?.toLowerCase() ?? "";
  if (!ip) return null;
  let working = ip;
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) into two 16-bit hex words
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

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned =
    rawIp
      .trim()
      .replace(/^\[|\]$/g, "")
      .split("%")[0] ?? "";
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4) return true;
    return isBlockedIpv4Bytes(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
  }
  if (ipVersion === 6) {
    const words = expandIpv6ToWords(cleaned);
    if (!words) return true;
    const isAllZero = words.every((w) => w === 0);
    if (isAllZero) return true; // ::
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1
    const isIpv4Compatible = words.slice(0, 6).every((w) => w === 0);
    if (isIpv4Compatible) return true; // ::/96 (deprecated IPv4-compatible IPv6)
    const isIpv4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped) {
      const w6 = words[6]!;
      const w7 = words[7]!;
      return isBlockedIpv4Bytes(w6 >> 8, w6 & 0xff, w7 >> 8, w7 & 0xff);
    }
    const isNat64WellKnown =
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      words[5] === 0;
    if (isNat64WellKnown) return true; // 64:ff9b::/96 (NAT64 well-known prefix)
    const first = words[0]!;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 (deprecated site-local)
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
    if (first === 0x2002) return true; // 2002::/16 (6to4)
    if (first === 0x2001 && words[1] === 0x0000) return true; // 2001:0000::/32 (Teredo)
    return false;
  }
  return true;
}

export interface PinnedHttpsWebhookTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

/**
 * Validates that an outbound webhook URL uses HTTPS, carries no embedded credentials,
 * does not target localhost/.local/private IP literals, and resolves via DNS only to public IPs.
 * Returns the parsed URL alongside a validated pinned IP address & family to prevent DNS rebinding TOCTOU.
 */
export async function assertSafeHttpsWebhookUrl(rawUrl: string): Promise<PinnedHttpsWebhookTarget> {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid webhook URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URL must use https:");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URL must not include embedded credentials");
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    throw new Error("Webhook URL missing hostname");
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new Error("Webhook URL host is not allowed");
  }

  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error("Webhook URL targets a blocked private or internal IP");
    }
    return {
      url: parsed,
      address: hostname,
      family: literalFamily === 6 ? 6 : 4,
    };
  }

  const records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error("Webhook URL hostname did not resolve");
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error("Webhook URL resolved to a blocked private or internal IP");
    }
  }
  const pinned = records[0]!;
  return {
    url: parsed,
    address: pinned.address,
    family: pinned.family === 6 ? 6 : 4,
  };
}

export function postPinnedHttpsJson(
  target: PinnedHttpsWebhookTarget,
  payload: unknown,
  timeoutMs: number,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const bodyStr = typeof payload === "string" ? payload : JSON.stringify(payload);
  const bodyBuf = Buffer.from(bodyStr, "utf8");
  const cleanHost = target.url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishOk = (status: number, body: string) => {
      if (!settled) {
        settled = true;
        resolve({ status, body });
      }
    };
    const finishErr = (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    const req = https.request(
      {
        protocol: target.url.protocol,
        hostname: target.url.hostname,
        port: target.url.port ? Number(target.url.port) : 443,
        path: `${target.url.pathname || "/"}${target.url.search || ""}`,
        method: "POST",
        servername: net.isIP(cleanHost) === 0 ? target.url.hostname : undefined,
        headers: {
          ...extraHeaders,
          host: target.url.host,
          "content-type": "application/json; charset=utf-8",
          "content-length": String(bodyBuf.length),
        },
        timeout: timeoutMs,
        lookup: (_hostname, options, callback) => {
          if (typeof options === "object" && options?.all) {
            callback(null, [{ address: target.address, family: target.family }]);
          } else {
            callback(null, target.address, target.family);
          }
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          if (total < 64 * 1024) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        res.on("end", () => {
          finishOk(res.statusCode ?? 0, Buffer.concat(chunks).toString("utf8"));
        });
        res.on("error", (err) => {
          finishErr(err instanceof Error ? err : new Error(String(err)));
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Webhook request timed out"));
    });
    req.on("error", (err) => {
      finishErr(err instanceof Error ? err : new Error(String(err)));
    });
    req.write(bodyBuf);
    req.end();
  });
}
