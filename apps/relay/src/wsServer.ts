import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 16 * 1024 * 1024; // 16 MiB per message

export class SimpleWebSocket extends EventEmitter {
  private readonly socket: Duplex;
  private buffer: Buffer = Buffer.alloc(0);
  private fragmentedOpcode: number | null = null;
  private fragmentChunks: Buffer[] = [];
  private fragmentBytes = 0;
  private closed = false;

  constructor(socket: Duplex) {
    super();
    this.socket = socket;

    socket.on("data", (chunk: Buffer) => {
      if (this.closed) return;
      this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
      this.drainFrames();
    });

    socket.on("close", () => {
      this.markClosed(1006, "Socket closed");
    });

    socket.on("error", (err: Error) => {
      if (this.listenerCount("error") > 0) {
        this.emit("error", err);
      }
      this.markClosed(1006, err.message);
    });
  }

  get isOpen(): boolean {
    return !this.closed && !this.socket.destroyed;
  }

  sendText(text: string): boolean {
    if (!this.isOpen) return false;
    return this.writeFrame(0x1, Buffer.from(text, "utf8"));
  }

  ping(payload = ""): boolean {
    if (!this.isOpen) return false;
    return this.writeFrame(0x9, Buffer.from(payload, "utf8"));
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    const reasonBuf = Buffer.from(reason.slice(0, 120), "utf8");
    const body = Buffer.alloc(2 + reasonBuf.length);
    body.writeUInt16BE(code, 0);
    reasonBuf.copy(body, 2);
    this.writeFrame(0x8, body);
    this.markClosed(code, reason);
    try {
      this.socket.end();
    } catch {
      // Ignore end error
    }
  }

  private markClosed(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.fragmentChunks = [];
    this.fragmentBytes = 0;
    this.emit("close", code, reason);
  }

  private writeFrame(opcode: number, payload: Buffer): boolean {
    if (this.closed || this.socket.destroyed) return false;
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
      return true;
    } catch {
      return false;
    }
  }

  private drainFrames(): void {
    while (!this.closed && this.buffer.length >= 2) {
      const b0 = this.buffer[0] ?? 0;
      const b1 = this.buffer[1] ?? 0;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, "Frame too large");
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, "Frame too large");
        return;
      }

      // RFC 6455 requires client-to-server frames to be masked
      if (!masked) {
        this.close(1002, "Client frames must be masked");
        return;
      }

      const totalLen = offset + 4 + payloadLen;
      if (this.buffer.length < totalLen) return;

      const maskKey = this.buffer.subarray(offset, offset + 4);
      const rawPayload = this.buffer.subarray(offset + 4, totalLen);
      const decoded = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i += 1) {
        decoded[i] = (rawPayload[i] ?? 0) ^ (maskKey[i & 3] ?? 0);
      }
      this.buffer = this.buffer.subarray(totalLen);

      if (opcode === 0x8) {
        const code = decoded.length >= 2 ? decoded.readUInt16BE(0) : 1000;
        const reason = decoded.length > 2 ? decoded.subarray(2).toString("utf8") : "";
        this.close(code, reason);
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        this.writeFrame(0x0a, decoded);
        this.emit("ping", decoded);
        continue;
      }
      if (opcode === 0x0a) {
        // Pong
        this.emit("pong", decoded);
        continue;
      }

      if (opcode === 0x0) {
        if (this.fragmentedOpcode === null) {
          this.close(1002, "Unexpected continuation frame");
          return;
        }
        this.fragmentBytes += decoded.length;
        if (this.fragmentBytes > MAX_FRAME_BYTES) {
          this.close(1009, "Message too large");
          return;
        }
        this.fragmentChunks.push(decoded);
        if (fin) {
          const full = Buffer.concat(this.fragmentChunks);
          const op = this.fragmentedOpcode;
          this.fragmentedOpcode = null;
          this.fragmentChunks = [];
          this.fragmentBytes = 0;
          if (op === 0x1) {
            this.emit("message", full.toString("utf8"));
          }
        }
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (!fin) {
          this.fragmentedOpcode = opcode;
          this.fragmentChunks = [decoded];
          this.fragmentBytes = decoded.length;
        } else if (opcode === 0x1) {
          this.emit("message", decoded.toString("utf8"));
        }
        continue;
      }

      this.close(1003, "Unsupported opcode");
      return;
    }
  }
}

/**
 * Completes an RFC 6455 HTTP/1.1 WebSocket upgrade handshake on a raw socket.
 */
export function acceptWebSocketUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head?: Buffer,
): SimpleWebSocket | null {
  const upgrade = String(req.headers.upgrade ?? "").toLowerCase();
  const key = String(req.headers["sec-websocket-key"] ?? "").trim();
  const version = String(req.headers["sec-websocket-version"] ?? "").trim();

  if (upgrade !== "websocket" || !key || version !== "13") {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return null;
  }

  const accept = crypto
    .createHash("sha1")
    .update(`${key}${WS_MAGIC_GUID}`)
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n",
    ].join("\r\n"),
  );

  const ws = new SimpleWebSocket(socket);
  if (head && head.length > 0) {
    socket.emit("data", head);
  }
  return ws;
}
