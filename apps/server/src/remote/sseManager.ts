import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  MAX_SSE_BACKPRESSURE_BYTES,
  MAX_SSE_CLIENTS_GLOBAL,
  MAX_SSE_CLIENTS_PER_DEVICE,
  MAX_SSE_TICKETS,
  SSE_TICKET_TTL_MS,
  sendJson,
} from "./httpHelpers.ts";

export class RemoteSseManager {
  readonly clients = new Map<ServerResponse, string>();
  private readonly tickets = new Map<string, { deviceId: string; expiresAt: number }>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  get size(): number {
    return this.clients.size;
  }

  hasOnlineClients(): boolean {
    return this.clients.size > 0;
  }

  getActiveDeviceIds(): Set<string> {
    return new Set<string>(this.clients.values());
  }

  countByDevice(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const devId of this.clients.values()) {
      counts.set(devId, (counts.get(devId) ?? 0) + 1);
    }
    return counts;
  }

  startHeartbeat(intervalMs = 20_000): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      for (const res of Array.from(this.clients.keys())) {
        this.writeChunk(res, "event: ping\ndata: {}\n\n");
      }
    }, intervalMs);
    this.heartbeatTimer.unref?.();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  writeChunk(res: ServerResponse, payload: string): void {
    if (res.writableEnded || res.destroyed || res.writableLength > MAX_SSE_BACKPRESSURE_BYTES) {
      this.clients.delete(res);
      try {
        res.destroy();
      } catch {
        // ignore
      }
      return;
    }
    try {
      res.write(payload);
    } catch {
      this.clients.delete(res);
      try {
        res.destroy();
      } catch {
        // ignore
      }
    }
  }

  broadcastAgyEvent(event: unknown): void {
    if (this.clients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of Array.from(this.clients.keys())) {
      this.writeChunk(res, payload);
    }
  }

  broadcastControlPlaneEvent(channel: string, payload: unknown): void {
    if (this.clients.size === 0) return;
    const frame = `event: rpc_event\ndata: ${JSON.stringify({
      channel,
      payload,
      ts: Date.now(),
    })}\n\n`;
    for (const res of Array.from(this.clients.keys())) {
      this.writeChunk(res, frame);
    }
  }

  issueTicket(deviceId: string): string {
    const now = Date.now();
    for (const [k, v] of this.tickets.entries()) {
      if (v.expiresAt <= now) this.tickets.delete(k);
    }
    while (this.tickets.size >= MAX_SSE_TICKETS) {
      const oldestKey = this.tickets.keys().next().value;
      if (!oldestKey) break;
      this.tickets.delete(oldestKey);
    }
    const ticket = crypto.randomBytes(24).toString("hex");
    this.tickets.set(ticket, { deviceId, expiresAt: now + SSE_TICKET_TTL_MS });
    return ticket;
  }

  consumeTicket(ticket: string): string | null {
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    this.tickets.delete(ticket);
    if (entry.expiresAt <= Date.now()) return null;
    return entry.deviceId;
  }

  attachClient(req: IncomingMessage, res: ServerResponse, deviceId: string): boolean {
    const sameDeviceStreams: ServerResponse[] = [];
    for (const [clientRes, ownerId] of this.clients.entries()) {
      if (ownerId === deviceId) sameDeviceStreams.push(clientRes);
    }
    while (sameDeviceStreams.length >= MAX_SSE_CLIENTS_PER_DEVICE) {
      const oldest = sameDeviceStreams.shift();
      if (!oldest) break;
      this.clients.delete(oldest);
      try {
        oldest.end();
      } catch {
        // ignore
      }
    }
    if (this.clients.size >= MAX_SSE_CLIENTS_GLOBAL) {
      sendJson(res, 503, { error: "Too many active remote event streams" });
      return false;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive",
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ deviceId })}\n\n`);
    this.clients.set(res, deviceId);
    const cleanupSse = () => {
      this.clients.delete(res);
    };
    req.once("close", cleanupSse);
    res.once("close", cleanupSse);
    res.once("error", cleanupSse);
    return true;
  }

  disconnectDevice(deviceId: string): void {
    for (const [ticket, entry] of this.tickets.entries()) {
      if (entry.deviceId === deviceId) this.tickets.delete(ticket);
    }
    for (const [res, ownerId] of this.clients.entries()) {
      if (ownerId === deviceId) {
        try {
          res.end();
        } catch {
          // ignore
        }
        this.clients.delete(res);
      }
    }
  }

  clearAll(): void {
    this.tickets.clear();
    for (const res of this.clients.keys()) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
