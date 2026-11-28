import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type {
  AcpNormalizedEvent,
  LanPairedDevice,
  LanWebUiStatus,
  PendingAskRequest,
  PendingPermissionRequest,
  Session,
  TranscriptBlock,
} from "@agy-desktop/shared";
import { generateQrSvg } from "./qrCodeSvg.ts";

const PAIRING_TTL_MS = 5 * 60 * 1000;
const PAIR_FAILURE_WINDOW_MS = 5 * 60 * 1000;
const MAX_GLOBAL_PAIR_FAILURES = 20;
const SSE_TICKET_TTL_MS = 30 * 1000;
const MAX_SSE_TICKETS = 256;
const MAX_PAIR_FAILURE_ENTRIES = 1024;
const MAX_BODY_BYTES = 256 * 1024;
const REMOTE_SPA_CSP =
  "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'self';";

interface StoredDevice extends LanPairedDevice {
  tokenHash: Buffer;
}

export interface LanWebUiDelegate {
  listSessions: () => Promise<Session[]>;
  getSessionTranscript: (sessionId: string) => Promise<{
    session: Session | null;
    blocks: TranscriptBlock[];
    pendingPermissions: PendingPermissionRequest[];
    pendingAsks: PendingAskRequest[];
    isRunning: boolean;
  }>;
  sendPrompt: (sessionId: string, text: string) => Promise<{ turnId: string; queued?: boolean }>;
  cancelTurn: (sessionId: string) => Promise<void>;
  respondPermission: (input: {
    requestId: string;
    decision: "allow_once" | "allow_session" | "deny";
    optionId?: string;
  }) => Promise<void>;
  respondAsk: (input: {
    requestId: string;
    optionIds: string[];
    customAnswer?: string;
  }) => Promise<void>;
  onAudit?: (
    action: string,
    summary: string,
    detail?: Record<string, unknown>,
    severity?: "info" | "warn" | "error",
  ) => void;
}

function sha256Buf(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function constantTimeEquals(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function listLanIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const preferred: string[] = [];
  const other: string[] = [];

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== "IPv4" || info.internal) continue;
      const addr = info.address;
      if (
        addr.startsWith("192.168.") ||
        addr.startsWith("10.") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr)
      ) {
        preferred.push(addr);
      } else if (!addr.startsWith("169.254.")) {
        other.push(addr);
      }
    }
  }
  const combined = Array.from(new Set([...preferred, ...other]));
  if (combined.length === 0) {
    combined.push("127.0.0.1");
  }
  return combined;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new Error("JSON body must be an object"));
        }
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

const REMOTE_SPA_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<title>AGY Desktop · Remote Control</title>
<style>
  :root { color-scheme: dark; --bg:#0d0e12; --card:#161821; --border:#272a36; --fg:#f4f4f6; --muted:#9aa0b2; --accent:#6d6af8; --danger:#ef4444; --ok:#22c55e; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--fg); min-height:100vh; display:flex; flex-direction:column; }
  header { display:flex; align-items:center; justify-content:space-between; padding:12px 16px; border-bottom:1px solid var(--border); background:var(--card); gap:8px; }
  .brand { font-weight:600; font-size:14px; display:flex; align-items:center; gap:8px; }
  .dot { width:8px; height:8px; border-radius:99px; background:var(--ok); display:inline-block; }
  button { background:var(--accent); color:#fff; border:none; border-radius:8px; padding:8px 12px; font-size:13px; cursor:pointer; }
  button.secondary { background:#232635; color:var(--fg); border:1px solid var(--border); }
  button.danger { background:var(--danger); }
  button:disabled { opacity:.5; cursor:not-allowed; }
  input, textarea { width:100%; background:#10121a; color:var(--fg); border:1px solid var(--border); border-radius:8px; padding:9px 11px; font-size:14px; font-family:inherit; }
  .pair-wrap { max-width:380px; margin:12vh auto; padding:20px; background:var(--card); border:1px solid var(--border); border-radius:14px; }
  .pair-wrap h1 { margin:0 0 8px; font-size:18px; }
  .pair-wrap p { margin:0 0 14px; font-size:13px; color:var(--muted); }
  .shell { flex:1; display:grid; grid-template-columns:260px 1fr; min-height:0; }
  @media (max-width: 720px) { .shell { grid-template-columns:1fr; } .sidebar { max-height:180px; border-right:none; border-bottom:1px solid var(--border); } }
  .sidebar { border-right:1px solid var(--border); overflow:auto; padding:10px; display:flex; flex-direction:column; gap:6px; background:#11131b; }
  .session-item { text-align:left; background:transparent; border:1px solid transparent; padding:8px 10px; border-radius:8px; color:var(--fg); }
  .session-item.active { background:var(--card); border-color:var(--accent); }
  .session-item small { display:block; color:var(--muted); font-size:11px; margin-top:2px; }
  .main { display:flex; flex-direction:column; min-height:0; height:calc(100vh - 53px); }
  .messages { flex:1; overflow:auto; padding:14px; display:flex; flex-direction:column; gap:10px; }
  .msg { padding:10px 12px; border-radius:10px; border:1px solid var(--border); background:var(--card); white-space:pre-wrap; word-break:break-word; font-size:13px; line-height:1.5; }
  .msg.user { align-self:flex-end; background:#1f2240; border-color:#3a3f7a; max-width:88%; }
  .msg.system { color:var(--muted); font-size:12px; }
  .approval { border:1px solid #d97706; background:#231b0e; padding:12px; border-radius:10px; }
  .approval-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
  .composer { border-top:1px solid var(--border); padding:10px 14px; display:flex; gap:8px; background:var(--card); align-items:flex-end; }
  .composer textarea { min-height:42px; max-height:120px; resize:none; }
  .err { color:#fca5a5; font-size:12px; margin-top:8px; }
</style>
</head>
<body>
<div id="root"></div>
<script>
(() => {
  const TOKEN_KEY = "agy_lan_token";
  const root = document.getElementById("root");
  let token = localStorage.getItem(TOKEN_KEY) || "";
  let sessions = [];
  let activeSessionId = null;
  let transcript = { blocks: [], pendingPermissions: [], pendingAsks: [], isRunning: false };
  let eventSource = null;
  let statusText = "Connecting…";

  async function api(path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    if (token) headers["Authorization"] = "Bearer " + token;
    const res = await fetch(path, Object.assign({}, opts, { headers }));
    if (res.status === 401) {
      logout();
      throw new Error("Session expired or revoked");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function logout() {
    token = "";
    localStorage.removeItem(TOKEN_KEY);
    if (eventSource) { eventSource.close(); eventSource = null; }
    renderPair();
  }

  async function pairWithCode(code, label) {
    const res = await fetch("/api/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim(), label: label || navigator.platform || "Mobile Browser" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Invalid pairing code");
    token = data.token;
    localStorage.setItem(TOKEN_KEY, token);
    history.replaceState({}, "", "/");
    await bootAuthed();
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"]/g, (ch) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;" }[ch]));
  }

  function renderPair(errMsg = "") {
    root.innerHTML = \`
      <div class="pair-wrap">
        <h1>AGY Desktop · LAN Remote</h1>
        <p>Enter the 6-digit pairing code displayed in Settings → LAN WebUI.</p>
        <input id="codeInput" inputmode="numeric" maxlength="6" placeholder="000000" />
        <input id="labelInput" style="margin-top:8px" placeholder="Device name (optional)" />
        <button id="pairBtn" style="margin-top:12px;width:100%">Pair Device</button>
        <div id="pairErr" class="err">\${escapeHtml(errMsg)}</div>
      </div>
    \`;
    const btn = document.getElementById("pairBtn");
    const codeInput = document.getElementById("codeInput");
    const labelInput = document.getElementById("labelInput");
    btn.onclick = async () => {
      btn.disabled = true;
      try { await pairWithCode(codeInput.value, labelInput.value); }
      catch (e) { renderPair(e.message || String(e)); }
    };
  }

  let reloadTimer = null;
  function scheduleReloadTranscript(sid) {
    if (reloadTimer) return;
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      if (activeSessionId === sid) void loadTranscript(sid);
    }, 260);
  }

  async function connectEvents() {
    if (eventSource) { eventSource.close(); eventSource = null; }
    let ticket = "";
    try {
      const res = await api("/api/events/ticket", { method: "POST" });
      ticket = res.ticket || "";
    } catch {
      statusText = "Reconnecting…";
      updateHeaderStatus();
      return;
    }
    if (!ticket) return;
    eventSource = new EventSource("/api/events?ticket=" + encodeURIComponent(ticket));
    eventSource.onopen = () => { statusText = "Live"; updateHeaderStatus(); };
    eventSource.onerror = () => {
      statusText = "Reconnecting…";
      updateHeaderStatus();
      if (eventSource) { eventSource.close(); eventSource = null; }
      if (token) setTimeout(() => { void connectEvents(); }, 3000);
    };
    eventSource.addEventListener("agy", (ev) => {
      try {
        const parsed = JSON.parse(ev.data);
        const evSid = parsed.sessionId || (parsed.request && parsed.request.sessionId) || null;
        if (parsed.type === "text_delta" || parsed.type === "thinking_delta") {
          return;
        }
        if (evSid && evSid === activeSessionId) {
          scheduleReloadTranscript(activeSessionId);
        } else if (parsed.type === "turn_completed" || parsed.type === "turn_started") {
          void loadSessions();
        }
      } catch {}
    });
  }

  function updateHeaderStatus() {
    const brand = document.getElementById("brandStatus");
    if (brand) brand.textContent = "AGY Remote · " + statusText;
  }

  async function loadSessions() {
    sessions = await api("/api/sessions");
    if (!activeSessionId && sessions.length > 0) {
      activeSessionId = sessions[0].id;
    }
    if (activeSessionId) {
      await loadTranscript(activeSessionId);
    } else {
      renderApp();
    }
  }

  async function loadTranscript(sid) {
    activeSessionId = sid;
    transcript = await api("/api/sessions/" + encodeURIComponent(sid) + "/transcript");
    renderApp();
  }

  function renderApp() {
    // Preserve in-progress user drafts & focus across live refreshes
    const prevPromptEl = document.getElementById("promptBox");
    const prevPromptVal = prevPromptEl ? prevPromptEl.value : "";
    const promptWasFocused = document.activeElement === prevPromptEl;
    const prevAskDrafts = {};
    root.querySelectorAll("[data-ask-input]").forEach((el) => {
      const k = el.getAttribute("data-ask-input");
      if (k) prevAskDrafts[k] = el.value;
    });

    const blocksHtml = (transcript.blocks || []).map((b) => {
      const text = b.kind === "text" ? (b.payload && b.payload.text) || ""
        : b.kind === "tool_call" ? "[Tool] " + ((b.payload && b.payload.title) || "tool") + " (" + ((b.payload && b.payload.status) || "") + ")"
        : b.kind === "thinking" ? "[Thinking] " + String((b.payload && b.payload.text) || "").slice(0, 160)
        : "[" + b.kind + "]";
      if (!text) return "";
      return \`<div class="msg \${escapeHtml(b.role)}">\${escapeHtml(text)}</div>\`;
    }).join("");

    const permsHtml = (transcript.pendingPermissions || []).map((p) => {
      const opts = p.options || [];
      const optFor = (kinds) => {
        const found = opts.find((o) => kinds.includes(o.kind));
        return found ? found.optionId : "";
      };
      const allowOnceOpt = optFor(["allow_once"]);
      const allowAlwaysOpt = optFor(["allow_always"]);
      const denyOpt = optFor(["reject_once", "reject_always"]);
      return \`
      <div class="approval">
        <div><strong>Permission Request:</strong> \${escapeHtml(p.toolTitle)} (\${escapeHtml(p.toolKind)})</div>
        <div class="approval-actions">
          <button data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_once" data-optid="\${escapeHtml(allowOnceOpt)}">Allow Once</button>
          <button class="secondary" data-perm="\${escapeHtml(p.requestId)}" data-dec="allow_session" data-optid="\${escapeHtml(allowAlwaysOpt)}">Allow Session</button>
          <button class="danger" data-perm="\${escapeHtml(p.requestId)}" data-dec="deny" data-optid="\${escapeHtml(denyOpt)}">Deny</button>
        </div>
      </div>
    \`;
    }).join("");

    const asksHtml = (transcript.pendingAsks || []).map((a) => \`
      <div class="approval">
        <div><strong>\${escapeHtml(a.title || "Question")}</strong></div>
        \${a.prompt ? \`<div style="margin-top:4px;font-size:12.5px;color:var(--fg)">\${escapeHtml(a.prompt)}</div>\` : ""}
        \${(a.options || []).length > 0 ? \`
          <div class="approval-actions">
            \${a.options.map((opt) => \`<button class="secondary" data-ask="\${escapeHtml(a.requestId)}" data-opt="\${escapeHtml(opt.optionId || opt.id || "")}">\${escapeHtml(opt.label)}</button>\`).join("")}
          </div>
        \` : ""}
        <div class="approval-actions" style="margin-top:8px">
          <input data-ask-input="\${escapeHtml(a.requestId)}" placeholder="Custom answer…" style="flex:1;min-width:140px" />
          <button data-ask-custom="\${escapeHtml(a.requestId)}">Submit</button>
        </div>
      </div>
    \`).join("");

    root.innerHTML = \`
      <header>
        <div class="brand"><span class="dot"></span><span id="brandStatus">AGY Remote · \${escapeHtml(statusText)}</span></div>
        <div style="display:flex;gap:8px">
          <button id="refreshBtn" class="secondary">Refresh</button>
          <button id="logoutBtn" class="secondary">Sign Out</button>
        </div>
      </header>
      <div class="shell">
        <aside class="sidebar">
          \${sessions.map((s) => \`
            <button class="session-item \${s.id === activeSessionId ? "active" : ""}" data-sid="\${escapeHtml(s.id)}">
              <div>\${escapeHtml(s.title)}</div>
              <small>\${escapeHtml(s.mode)} · \${escapeHtml(s.permissionMode)}</small>
            </button>
          \`).join("") || '<div style="color:var(--muted);font-size:12px;padding:8px">No sessions</div>'}
        </aside>
        <main class="main">
          <div id="msgList" class="messages">
            \${blocksHtml || '<div class="msg system">No messages in this session yet.</div>'}
            \${permsHtml}
            \${asksHtml}
          </div>
          <div class="composer">
            <textarea id="promptBox" placeholder="Send prompt to active session…"></textarea>
            \${transcript.isRunning
              ? '<button id="cancelBtn" class="danger">Cancel</button>'
              : '<button id="sendBtn">Send</button>'}
          </div>
        </main>
      </div>
    \`;

    const restoredPromptEl = document.getElementById("promptBox");
    if (restoredPromptEl && prevPromptVal) {
      restoredPromptEl.value = prevPromptVal;
    }
    if (restoredPromptEl && promptWasFocused) {
      restoredPromptEl.focus();
    }
    root.querySelectorAll("[data-ask-input]").forEach((el) => {
      const k = el.getAttribute("data-ask-input");
      if (k && prevAskDrafts[k]) el.value = prevAskDrafts[k];
    });

    document.getElementById("logoutBtn").onclick = logout;
    document.getElementById("refreshBtn").onclick = () => void loadSessions();
    root.querySelectorAll("[data-sid]").forEach((el) => {
      el.onclick = () => void loadTranscript(el.getAttribute("data-sid"));
    });
    root.querySelectorAll("[data-perm]").forEach((el) => {
      el.onclick = async () => {
        const optionId = el.getAttribute("data-optid") || undefined;
        await api("/api/permissions/" + encodeURIComponent(el.getAttribute("data-perm")), {
          method: "POST",
          body: JSON.stringify({ decision: el.getAttribute("data-dec"), optionId }),
        });
        if (activeSessionId) await loadTranscript(activeSessionId);
      };
    });
    root.querySelectorAll("[data-ask]").forEach((el) => {
      el.onclick = async () => {
        const optId = el.getAttribute("data-opt");
        if (!optId) return;
        await api("/api/asks/" + encodeURIComponent(el.getAttribute("data-ask")), {
          method: "POST",
          body: JSON.stringify({ optionIds: [optId] }),
        });
        if (activeSessionId) await loadTranscript(activeSessionId);
      };
    });
    root.querySelectorAll("[data-ask-custom]").forEach((el) => {
      el.onclick = async () => {
        const reqId = el.getAttribute("data-ask-custom");
        const inputEl = root.querySelector('[data-ask-input="' + CSS.escape(reqId) + '"]');
        const customAnswer = inputEl ? (inputEl.value || "").trim() : "";
        if (!customAnswer) return;
        await api("/api/asks/" + encodeURIComponent(reqId), {
          method: "POST",
          body: JSON.stringify({ optionIds: [], customAnswer }),
        });
        if (activeSessionId) await loadTranscript(activeSessionId);
      };
    });
    const sendBtn = document.getElementById("sendBtn");
    if (sendBtn) {
      sendBtn.onclick = async () => {
        const box = document.getElementById("promptBox");
        const text = (box.value || "").trim();
        if (!text || !activeSessionId) return;
        sendBtn.disabled = true;
        try {
          await api("/api/sessions/" + encodeURIComponent(activeSessionId) + "/prompt", {
            method: "POST",
            body: JSON.stringify({ text }),
          });
          box.value = "";
          await loadTranscript(activeSessionId);
        } catch (err) {
          alert(err && err.message ? err.message : String(err));
        } finally {
          sendBtn.disabled = false;
        }
      };
    }
    const cancelBtn = document.getElementById("cancelBtn");
    if (cancelBtn) {
      cancelBtn.onclick = async () => {
        if (!activeSessionId) return;
        await api("/api/sessions/" + encodeURIComponent(activeSessionId) + "/cancel", { method: "POST" });
        await loadTranscript(activeSessionId);
      };
    }
    const msgList = document.getElementById("msgList");
    if (msgList) msgList.scrollTop = msgList.scrollHeight;
  }

  async function bootAuthed() {
    connectEvents();
    await loadSessions();
  }

  const params = new URLSearchParams(location.search);
  const autoCode = params.get("code");
  if (autoCode && !token) {
    pairWithCode(autoCode, "QR Mobile").catch((e) => renderPair(e.message || String(e)));
  } else if (token) {
    bootAuthed().catch(() => renderPair("Session expired. Please pair again."));
  } else {
    renderPair();
  }
})();
</script>
</body>
</html>`;

export class LanWebUiServer {
  private readonly delegate: LanWebUiDelegate;
  private readonly devicesFilePath?: string;
  private server: http.Server | null = null;
  private boundPort = 39393;
  private pairingCode: string | null = null;
  private pairingExpiresAt: number | null = null;
  private devices = new Map<string, StoredDevice>();
  private sseClients = new Map<ServerResponse, string>();
  private sseTickets = new Map<string, { deviceId: string; expiresAt: number }>();
  private pairFailuresByIp = new Map<
    string,
    { count: number; windowStart: number; lockedUntil: number }
  >();
  private globalPairFailures = { count: 0, windowStart: 0 };
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lastError: string | null = null;

  constructor(delegate: LanWebUiDelegate & { devicesFilePath?: string }) {
    this.delegate = delegate;
    this.devicesFilePath = delegate.devicesFilePath;
    this.loadPersistedDevices();
  }

  private loadPersistedDevices(): void {
    if (!this.devicesFilePath || !fs.existsSync(this.devicesFilePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.devicesFilePath, "utf8")) as Array<{
        id: string;
        label: string;
        userAgent?: string;
        pairedAt: number;
        lastSeenAt: number;
        tokenHashHex: string;
      }>;
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (
          typeof item?.id === "string" &&
          typeof item.label === "string" &&
          typeof item.tokenHashHex === "string" &&
          /^[0-9a-f]{64}$/i.test(item.tokenHashHex)
        ) {
          this.devices.set(item.id, {
            id: item.id,
            label: item.label,
            userAgent: typeof item.userAgent === "string" ? item.userAgent : "",
            pairedAt: typeof item.pairedAt === "number" ? item.pairedAt : Date.now(),
            lastSeenAt: typeof item.lastSeenAt === "number" ? item.lastSeenAt : Date.now(),
            tokenHash: Buffer.from(item.tokenHashHex, "hex"),
          });
        }
      }
    } catch {
      // Ignore corrupt file; start with empty device set
    }
  }

  private persistDevices(): void {
    if (!this.devicesFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.devicesFilePath), { recursive: true });
      const serialized = Array.from(this.devices.values()).map((d) => ({
        id: d.id,
        label: d.label,
        userAgent: d.userAgent,
        pairedAt: d.pairedAt,
        lastSeenAt: d.lastSeenAt,
        tokenHashHex: d.tokenHash.toString("hex"),
      }));
      fs.writeFileSync(this.devicesFilePath, `${JSON.stringify(serialized, null, 2)}\n`, "utf8");
    } catch {
      // Non-fatal
    }
  }

  getStatus(): LanWebUiStatus {
    const running = Boolean(this.server?.listening);
    if (running && (!this.pairingCode || (this.pairingExpiresAt ?? 0) <= Date.now())) {
      this.generatePairingCode();
    }
    const addrs = running ? listLanIpv4Addresses() : [];
    const urls = addrs.map((ip) => `http://${ip}:${this.boundPort}`);
    const primaryUrl = urls[0] ?? null;
    const qrTarget =
      running && primaryUrl && this.pairingCode
        ? `${primaryUrl}/?code=${this.pairingCode}`
        : primaryUrl;
    const qrSvg = qrTarget ? generateQrSvg(qrTarget) : null;

    const pairedDevices: LanPairedDevice[] = Array.from(this.devices.values())
      .map(({ tokenHash: _omit, ...rest }) => rest)
      .sort((a, b) => b.pairedAt - a.pairedAt);

    return {
      running,
      port: this.boundPort,
      urls,
      primaryUrl,
      pairingCode: running ? this.pairingCode : null,
      pairingExpiresAt: running ? this.pairingExpiresAt : null,
      qrSvg,
      pairedDevices,
      error: this.lastError,
    };
  }

  private generatePairingCode(): void {
    this.pairingCode = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    this.pairingExpiresAt = Date.now() + PAIRING_TTL_MS;
  }

  refreshPairingCode(): LanWebUiStatus {
    this.generatePairingCode();
    this.delegate.onAudit?.(
      "lan.refresh_code",
      "Refreshed LAN WebUI pairing code",
      { port: this.boundPort },
      "info",
    );
    return this.getStatus();
  }

  async start(port = 39393): Promise<LanWebUiStatus> {
    if (this.server?.listening) {
      if (port === 0 || port === this.boundPort) {
        return this.getStatus();
      }
      await this.stop();
    }
    this.lastError = null;
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", (err) => {
        this.lastError = err.message;
        reject(err);
      });
      server.listen(port, "0.0.0.0", () => {
        resolve();
      });
    });

    const address = server.address();
    this.boundPort =
      address && typeof address === "object" && typeof address.port === "number"
        ? address.port
        : port;
    this.server = server;
    this.generatePairingCode();

    this.heartbeatTimer = setInterval(() => {
      for (const res of this.sseClients.keys()) {
        try {
          res.write(": ping\n\n");
        } catch {
          this.sseClients.delete(res);
        }
      }
    }, 20_000);
    this.heartbeatTimer.unref?.();

    this.delegate.onAudit?.(
      "lan.start",
      `Started LAN WebUI server on port ${this.boundPort}`,
      { port: this.boundPort },
      "info",
    );
    return this.getStatus();
  }

  async stop(): Promise<LanWebUiStatus> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const res of this.sseClients.keys()) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    this.sseTickets.clear();
    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => resolve(), 1_500);
        timer.unref?.();
        try {
          (srv as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
        } catch {
          // ignore
        }
        srv.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      this.delegate.onAudit?.("lan.stop", "Stopped LAN WebUI server", { port: this.boundPort });
    }
    return this.getStatus();
  }

  revokeDevice(deviceId: string): LanWebUiStatus {
    const existed = this.devices.delete(deviceId);
    for (const [ticket, entry] of this.sseTickets.entries()) {
      if (entry.deviceId === deviceId) {
        this.sseTickets.delete(ticket);
      }
    }
    for (const [res, ownerId] of this.sseClients.entries()) {
      if (ownerId === deviceId) {
        try {
          res.end();
        } catch {
          // ignore
        }
        this.sseClients.delete(res);
      }
    }
    if (existed) {
      this.persistDevices();
      this.delegate.onAudit?.(
        "lan.revoke_device",
        `Revoked LAN paired device ${deviceId}`,
        { deviceId },
        "warn",
      );
    }
    return this.getStatus();
  }

  revokeAll(): LanWebUiStatus {
    const count = this.devices.size;
    this.devices.clear();
    this.sseTickets.clear();
    this.persistDevices();
    for (const res of this.sseClients.keys()) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
    if (count > 0) {
      this.delegate.onAudit?.(
        "lan.revoke_all",
        `Revoked all ${count} paired LAN devices`,
        { count },
        "warn",
      );
    }
    return this.getStatus();
  }

  broadcastEvent(event: AcpNormalizedEvent): void {
    if (this.sseClients.size === 0) return;
    const payload = `event: agy\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of this.sseClients.keys()) {
      try {
        res.write(payload);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }

  private issueSseTicket(deviceId: string): string {
    const now = Date.now();
    for (const [k, v] of this.sseTickets.entries()) {
      if (v.expiresAt <= now) this.sseTickets.delete(k);
    }
    while (this.sseTickets.size >= MAX_SSE_TICKETS) {
      const oldestKey = this.sseTickets.keys().next().value;
      if (!oldestKey) break;
      this.sseTickets.delete(oldestKey);
    }
    const ticket = crypto.randomBytes(24).toString("hex");
    this.sseTickets.set(ticket, { deviceId, expiresAt: now + SSE_TICKET_TTL_MS });
    return ticket;
  }

  private consumeSseTicket(ticket: string): StoredDevice | null {
    const entry = this.sseTickets.get(ticket);
    if (!entry) return null;
    this.sseTickets.delete(ticket);
    if (entry.expiresAt <= Date.now()) return null;
    const device = this.devices.get(entry.deviceId);
    if (!device) return null;
    device.lastSeenAt = Date.now();
    return device;
  }

  private prunePairFailures(nowTs: number, windowMs: number): void {
    for (const [ip, rec] of this.pairFailuresByIp.entries()) {
      if (rec.lockedUntil <= nowTs && nowTs - rec.windowStart >= windowMs) {
        this.pairFailuresByIp.delete(ip);
      }
    }
    while (this.pairFailuresByIp.size >= MAX_PAIR_FAILURE_ENTRIES) {
      const oldestIp = this.pairFailuresByIp.keys().next().value;
      if (!oldestIp) break;
      this.pairFailuresByIp.delete(oldestIp);
    }
  }

  private authenticate(req: IncomingMessage, url: URL): StoredDevice | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      const rawToken = authHeader.slice(7).trim();
      if (!rawToken) return null;
      const candidateHash = sha256Buf(rawToken);
      for (const device of this.devices.values()) {
        if (constantTimeEquals(device.tokenHash, candidateHash)) {
          device.lastSeenAt = Date.now();
          return device;
        }
      }
      return null;
    }
    if (url.pathname === "/api/events") {
      const ticket = url.searchParams.get("ticket")?.trim() ?? "";
      if (ticket) {
        return this.consumeSseTicket(ticket);
      }
    }
    return null;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${this.boundPort}`);
    const pathname = url.pathname;

    try {
      // Static responsive SPA root
      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": REMOTE_SPA_CSP,
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "no-referrer",
        });
        res.end(REMOTE_SPA_HTML);
        return;
      }

      // Public pairing endpoint (strictly one-time 6-digit code with TTL, timingSafeEqual, Origin check, IP rate-limit, and global circuit breaker)
      if (method === "POST" && pathname === "/api/pair") {
        const originHeader = req.headers.origin;
        if (typeof originHeader === "string" && originHeader.trim()) {
          let originHost = "";
          try {
            originHost = new URL(originHeader.trim()).host.toLowerCase();
          } catch {
            originHost = "";
          }
          const reqHost =
            typeof req.headers.host === "string" ? req.headers.host.trim().toLowerCase() : "";
          if (!originHost || !reqHost || originHost !== reqHost) {
            sendJson(res, 403, { error: "Cross-origin pairing request rejected" });
            return;
          }
        }
        const clientIp = req.socket.remoteAddress ?? "unknown";
        const nowTs = Date.now();
        const failure = this.pairFailuresByIp.get(clientIp);
        if (failure && failure.lockedUntil > nowTs) {
          const retrySec = Math.max(1, Math.ceil((failure.lockedUntil - nowTs) / 1000));
          res.setHeader("Retry-After", String(retrySec));
          sendJson(res, 429, {
            error: `Too many failed pairing attempts. Try again in ${retrySec}s.`,
          });
          return;
        }
        const body = await readJsonBody(req);
        const code = typeof body.code === "string" ? body.code.trim() : "";
        const label =
          typeof body.label === "string" && body.label.trim()
            ? body.label.trim().slice(0, 64)
            : "LAN Device";
        if (
          !this.pairingCode ||
          !this.pairingExpiresAt ||
          nowTs > this.pairingExpiresAt ||
          !code ||
          !constantTimeEquals(sha256Buf(code), sha256Buf(this.pairingCode))
        ) {
          const windowMs = PAIR_FAILURE_WINDOW_MS;
          const prev =
            failure && nowTs - failure.windowStart < windowMs
              ? failure
              : { count: 0, windowStart: nowTs, lockedUntil: 0 };
          const nextCount = prev.count + 1;
          const lockedUntil = nextCount >= 5 ? nowTs + windowMs : 0;
          this.prunePairFailures(nowTs, windowMs);
          this.pairFailuresByIp.set(clientIp, {
            count: nextCount,
            windowStart: prev.windowStart,
            lockedUntil,
          });
          if (nowTs - this.globalPairFailures.windowStart >= windowMs) {
            this.globalPairFailures = { count: 1, windowStart: nowTs };
          } else {
            this.globalPairFailures.count += 1;
          }
          if (this.globalPairFailures.count >= MAX_GLOBAL_PAIR_FAILURES) {
            this.generatePairingCode();
            this.globalPairFailures = { count: 0, windowStart: nowTs };
            this.delegate.onAudit?.(
              "lan.pair_global_circuit_breaker",
              "Global pairing failure threshold reached; rotated pairing code",
              { clientIp, threshold: MAX_GLOBAL_PAIR_FAILURES },
              "warn",
            );
            res.setHeader("Retry-After", String(Math.ceil(windowMs / 1000)));
            sendJson(res, 429, {
              error: "Too many failed pairing attempts globally. Pairing code has been rotated.",
            });
            return;
          }
          if (lockedUntil > 0) {
            this.delegate.onAudit?.(
              "lan.pair_rate_limited",
              `Blocked brute-force pairing attempts from ${clientIp}`,
              { clientIp, attempts: nextCount },
              "warn",
            );
          }
          sendJson(res, 401, { error: "Invalid or expired pairing code" });
          return;
        }
        this.pairFailuresByIp.delete(clientIp);
        const token = crypto.randomBytes(32).toString("hex");
        const now = Date.now();
        const device: StoredDevice = {
          id: crypto.randomUUID(),
          label,
          userAgent: String(req.headers["user-agent"] ?? "").slice(0, 120),
          pairedAt: now,
          lastSeenAt: now,
          tokenHash: sha256Buf(token),
        };
        this.devices.set(device.id, device);
        this.persistDevices();
        // Consume one-time code and rotate immediately
        this.generatePairingCode();
        this.delegate.onAudit?.(
          "lan.pair",
          `Paired LAN device "${device.label}"`,
          { deviceId: device.id, label: device.label },
          "info",
        );
        const { tokenHash: _omit, ...publicDevice } = device;
        sendJson(res, 200, { token, device: publicDevice });
        return;
      }

      // Every other /api/* endpoint MUST pass Bearer token auth
      if (pathname.startsWith("/api/")) {
        const authed = this.authenticate(req, url);
        if (!authed) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }

        if (method === "GET" && pathname === "/api/status") {
          sendJson(res, 200, {
            ok: true,
            deviceId: authed.id,
            label: authed.label,
            pairedAt: authed.pairedAt,
          });
          return;
        }

        if (method === "POST" && pathname === "/api/events/ticket") {
          const ticket = this.issueSseTicket(authed.id);
          sendJson(res, 200, { ticket, expiresInMs: SSE_TICKET_TTL_MS });
          return;
        }

        if (method === "GET" && pathname === "/api/events") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          });
          res.write(`event: connected\ndata: ${JSON.stringify({ deviceId: authed.id })}\n\n`);
          this.sseClients.set(res, authed.id);
          req.on("close", () => {
            this.sseClients.delete(res);
          });
          return;
        }

        if (method === "GET" && pathname === "/api/sessions") {
          const sessions = await this.delegate.listSessions();
          sendJson(res, 200, sessions);
          return;
        }

        const transcriptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/transcript$/);
        if (method === "GET" && transcriptMatch?.[1]) {
          const sessionId = decodeURIComponent(transcriptMatch[1]);
          const data = await this.delegate.getSessionTranscript(sessionId);
          sendJson(res, 200, data);
          return;
        }

        const promptMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/prompt$/);
        if (method === "POST" && promptMatch?.[1]) {
          const sessionId = decodeURIComponent(promptMatch[1]);
          const body = await readJsonBody(req);
          const text = typeof body.text === "string" ? body.text.trim() : "";
          if (!text) {
            sendJson(res, 400, { error: "Prompt text is required" });
            return;
          }
          const result = await this.delegate.sendPrompt(sessionId, text);
          sendJson(res, 200, { ok: true, ...result });
          return;
        }

        const cancelMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/cancel$/);
        if (method === "POST" && cancelMatch?.[1]) {
          const sessionId = decodeURIComponent(cancelMatch[1]);
          await this.delegate.cancelTurn(sessionId);
          sendJson(res, 200, { ok: true });
          return;
        }

        const permMatch = pathname.match(/^\/api\/permissions\/([^/]+)$/);
        if (method === "POST" && permMatch?.[1]) {
          const requestId = decodeURIComponent(permMatch[1]);
          const body = await readJsonBody(req);
          const decision = body.decision;
          if (decision !== "allow_once" && decision !== "allow_session" && decision !== "deny") {
            sendJson(res, 400, { error: "Invalid permission decision" });
            return;
          }
          await this.delegate.respondPermission({
            requestId,
            decision,
            optionId: typeof body.optionId === "string" ? body.optionId : undefined,
          });
          sendJson(res, 200, { ok: true });
          return;
        }

        const askMatch = pathname.match(/^\/api\/asks\/([^/]+)$/);
        if (method === "POST" && askMatch?.[1]) {
          const requestId = decodeURIComponent(askMatch[1]);
          const body = await readJsonBody(req);
          const optionIds = Array.isArray(body.optionIds)
            ? body.optionIds.filter((item): item is string => typeof item === "string")
            : [];
          const customAnswer =
            typeof body.customAnswer === "string" ? body.customAnswer : undefined;
          await this.delegate.respondAsk({ requestId, optionIds, customAnswer });
          sendJson(res, 200, { ok: true });
          return;
        }

        sendJson(res, 404, { error: "API route not found" });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  }
}
