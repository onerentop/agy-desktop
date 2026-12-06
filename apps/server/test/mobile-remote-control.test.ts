import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type {
  ModelOption,
  PendingAskRequest,
  PendingPermissionRequest,
  PlanApproval,
  Project,
  Session,
} from "@agy-desktop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ControlPlaneRouter } from "../src/controlPlaneRouter.ts";
import { resolveLocalImageToDataUrl } from "../src/ipc.ts";
import { LanWebUiServer } from "../src/lanWebUiServer.ts";
import { RelayTunnelClient } from "../src/relayClient.ts";
import {
  CloudflareTunnelController,
  classifyNetworkAddresses,
  detectTailscaleInfo,
  extractTryCloudflareUrl,
  isLanIpv4,
  isTailscaleIpv4,
} from "../src/remoteNetwork.ts";
import {
  buildMobileOpenDeepLink,
  normalizeBarkEndpoint,
  RemotePushService,
} from "../src/remotePushService.ts";
import { REMOTE_SPA_HTML } from "../src/remoteSpa.ts";
import { InteractiveTerminalService } from "../src/terminalService.ts";

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now();
  return {
    id: "sess-mobile-1",
    projectId: "proj-1",
    title: "Mobile Control Session",
    acpSessionId: null,
    mode: "agent",
    permissionMode: "ask",
    modelId: "gemini-2.5-pro",
    thoughtLevel: "medium",
    pinned: false,
    archived: false,
    isScheduled: false,
    scheduledTaskId: null,
    worktreePath: null,
    worktreeBranch: null,
    worktreeBaseBranch: null,
    worktreeStatus: null,
    parentSessionId: null,
    workerRole: null,
    workerStatus: null,
    workerTask: null,
    workerSummary: null,
    importSource: null,
    importExternalId: null,
    fastMode: false,
    titleSource: "auto",
    customModeId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = Date.now();
  return {
    id: "proj-1",
    name: "agy-desktop",
    rootPath: "/workspace/agy-desktop",
    additionalRoots: [],
    pinned: true,
    archived: false,
    sortOrder: 0,
    instructionsEnabled: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makePlan(overrides: Partial<PlanApproval> = {}): PlanApproval {
  const now = Date.now();
  return {
    id: "plan-1",
    sessionId: "sess-mobile-1",
    turnId: "turn-1",
    kind: "plan",
    version: 2,
    title: "Implement Mobile PWA",
    planMarkdown: "## Plan\n- Build API\n- Add tests",
    status: "pending",
    approvedPermissionMode: null,
    artifactRelPath: null,
    artifactSha256: null,
    executionState: null,
    createdAt: now,
    resolvedAt: null,
    ...overrides,
  };
}

function rawHttpRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        method: options.method ?? "GET",
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

describe("Mobile Remote Control (PWA, Dual-Mode Auth, Security Boundaries, Plan/Diff & Network)", () => {
  const activeServers: LanWebUiServer[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop();
      if (srv) await srv.stop();
    }
  });

  it("supports HttpOnly Cookie + Bearer dual-mode auth, CSRF header enforcement, Origin checks, Host allowlist & logout revocation", async () => {
    const session = makeSession();
    const audits: Array<{ action: string; summary: string }> = [];
    const prompts: string[] = [];

    const srv = new LanWebUiServer({
      listSessions: async () => [session],
      getSessionTranscript: async () => ({
        session,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
      }),
      sendPrompt: async (_sid, text) => {
        prompts.push(text);
        return { turnId: "t-cookie-1" };
      },
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      onAudit: (action, summary) => {
        audits.push({ action, summary });
      },
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    // 1. Pair returns both JSON { token, device } and HttpOnly SameSite=Lax Set-Cookie
    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "iPhone 16 Pro" }),
    });
    expect(pairRes.status).toBe(200);
    const setCookie = pairRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("agy_remote_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    const cookiePair = setCookie.split(";")[0] ?? "";
    const pairJson = (await pairRes.json()) as { token: string; device: { id: string } };
    expect(pairJson.token.length).toBeGreaterThanOrEqual(64);

    // 2. Cookie-only GET /api/status succeeds
    const statusRes = await fetch(`${base}/api/status`, {
      headers: { Cookie: cookiePair },
    });
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      ok: boolean;
      allowRemoteFullAccess: boolean;
    };
    expect(statusBody.ok).toBe(true);
    expect(statusBody.allowRemoteFullAccess).toBe(false);

    // 3. Cookie-only POST WITHOUT X-AGY-Remote: 1 is rejected with 403 (anti-CSRF)
    const noCsrf = await fetch(`${base}/api/sessions/${session.id}/prompt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
      },
      body: JSON.stringify({ text: "csrf attempt" }),
    });
    expect(noCsrf.status).toBe(403);

    // 4. Cross-origin POST is rejected with 403
    const crossOrigin = await fetch(`${base}/api/sessions/${session.id}/prompt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
        "X-AGY-Remote": "1",
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify({ text: "cross origin" }),
    });
    expect(crossOrigin.status).toBe(403);

    // 5. Cookie + X-AGY-Remote: 1 succeeds
    const okWrite = await fetch(`${base}/api/sessions/${session.id}/prompt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
        "X-AGY-Remote": "1",
      },
      body: JSON.stringify({ text: "Run tests please" }),
    });
    expect(okWrite.status).toBe(200);
    expect(prompts).toEqual(["Run tests please"]);

    // 6. DNS Rebinding: Untrusted Host header returns 403 and records audit event
    const rebindRes = await rawHttpRequest({
      port: st.port,
      path: "/api/sessions",
      headers: {
        Host: "evil.attacker.com:39393",
        Authorization: `Bearer ${pairJson.token}`,
      },
    });
    expect(rebindRes.status).toBe(403);
    expect(audits.some((a) => a.action === "lan.host_rejected")).toBe(true);

    // 7. POST /api/logout clears cookie and revokes token
    const logoutRes = await fetch(`${base}/api/logout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
        "X-AGY-Remote": "1",
      },
      body: JSON.stringify({ revoke: true }),
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie") ?? "").toContain("Max-Age=0");

    const afterLogout = await fetch(`${base}/api/status`, {
      headers: { Cookie: cookiePair },
    });
    expect(afterLogout.status).toBe(401);
  });

  it("exposes projects, models, session create/patch, plan approval, approvals aggregation, read-only diff & blocks full-access escalation by default", async () => {
    const project = makeProject();
    let currentSession = makeSession();
    const pendingPlan = makePlan();
    const pendingPerm: PendingPermissionRequest = {
      requestId: "perm-1",
      sessionId: currentSession.id,
      toolCallId: "tc-1",
      toolKind: "execute",
      toolTitle: "run_command",
      toolKey: "run_command",
      options: [{ optionId: "opt-allow", name: "Allow", kind: "allow_once" }],
      createdAt: Date.now(),
    };
    const pendingAsk: PendingAskRequest = {
      requestId: "ask-1",
      sessionId: currentSession.id,
      toolCallId: "tc-2",
      title: "Select DB",
      prompt: "Which database driver?",
      multiSelect: false,
      options: [{ optionId: "sqlite", label: "SQLite" }],
      createdAt: Date.now(),
    };
    const models: ModelOption[] = [
      {
        id: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        thoughtLevels: [{ value: "high", label: "High" }],
      },
    ];
    const audits: Array<{ action: string; severity?: string }> = [];
    const resolvePlanSpy = vi.fn(async (input) => ({
      ...pendingPlan,
      status: input.decision,
      approvedPermissionMode: input.permissionMode ?? null,
      resolvedAt: Date.now(),
    }));

    const hugeDiff = `+${"x".repeat(130_000)}`;

    const srv = new LanWebUiServer({
      listSessions: async () => [currentSession],
      getSessionTranscript: async () => ({
        session: currentSession,
        blocks: [],
        pendingPermissions: [pendingPerm],
        pendingAsks: [pendingAsk],
        pendingPlans: [pendingPlan],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      listProjects: async () => [project],
      listModels: async () => ({
        models,
        defaultModelId: "gemini-2.5-pro",
        defaultThoughtLevel: "high",
      }),
      createSession: async (input) =>
        makeSession({
          id: "sess-created-2",
          projectId: input.projectId,
          title: input.title ?? "New Session",
          mode: input.mode ?? "agent",
          permissionMode: input.permissionMode ?? "ask",
        }),
      updateSession: async (input) => {
        currentSession = {
          ...currentSession,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.mode !== undefined ? { mode: input.mode } : {}),
          ...(input.permissionMode !== undefined ? { permissionMode: input.permissionMode } : {}),
          ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
        };
        return currentSession;
      },
      resolvePlan: resolvePlanSpy,
      getSessionDiff: async () => ({
        status: { isGitRepo: true, branch: "main", dirtyCount: 1 },
        entries: [{ relPath: "src/app.ts", status: "modified", diff: hugeDiff }],
        projectPath: project.rootPath,
      }),
      getAllPendingApprovals: async () => ({
        permissions: [pendingPerm],
        asks: [pendingAsk],
        plans: [pendingPlan],
      }),
      onAudit: (action, _summary, _detail, severity) => {
        audits.push({ action, severity });
      },
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "Pixel 9" }),
    });
    const { token } = (await pairRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // Projects & Models
    const projRes = await fetch(`${base}/api/projects`, { headers: authHeaders });
    expect(projRes.status).toBe(200);
    expect(((await projRes.json()) as Project[])[0]?.id).toBe("proj-1");

    const modelsRes = await fetch(`${base}/api/models`, { headers: authHeaders });
    expect(modelsRes.status).toBe(200);
    expect(((await modelsRes.json()) as { models: ModelOption[] }).models).toHaveLength(1);

    // Invalid mode returns 400
    const badMode = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ projectId: "proj-1", mode: "god-mode" }),
    });
    expect(badMode.status).toBe(400);

    // Default security boundary blocks full-access escalation across create, patch, and plan resolve
    const blockedCreate = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ projectId: "proj-1", permissionMode: "full-access" }),
    });
    expect(blockedCreate.status).toBe(403);

    const blockedPatch = await fetch(`${base}/api/sessions/${currentSession.id}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ permissionMode: "full-access" }),
    });
    expect(blockedPatch.status).toBe(403);

    const blockedPlan = await fetch(`${base}/api/plans/${pendingPlan.id}/resolve`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ decision: "approved", permissionMode: "full-access" }),
    });
    expect(blockedPlan.status).toBe(403);
    expect(audits.filter((a) => a.action === "lan.permission_escalation_blocked")).toHaveLength(3);

    // Safe session create & patch succeed
    const createdRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        projectId: "proj-1",
        title: "Fix mobile layout",
        mode: "plan",
        permissionMode: "accept-edits",
      }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as Session;
    expect(created.mode).toBe("plan");

    const patchedRes = await fetch(`${base}/api/sessions/${currentSession.id}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ mode: "goal", permissionMode: "auto" }),
    });
    expect(patchedRes.status).toBe(200);
    expect(((await patchedRes.json()) as Session).mode).toBe("goal");

    // Transcript includes pendingPlans & /api/approvals aggregates all 3 types
    const trRes = await fetch(`${base}/api/sessions/${currentSession.id}/transcript`, {
      headers: authHeaders,
    });
    const trBody = (await trRes.json()) as { pendingPlans: PlanApproval[] };
    expect(trBody.pendingPlans).toHaveLength(1);

    const appRes = await fetch(`${base}/api/approvals`, { headers: authHeaders });
    const appBody = (await appRes.json()) as {
      permissions: PendingPermissionRequest[];
      asks: PendingAskRequest[];
      plans: PlanApproval[];
    };
    expect(appBody.permissions).toHaveLength(1);
    expect(appBody.asks).toHaveLength(1);
    expect(appBody.plans).toHaveLength(1);

    // Plan resolve with safe permission mode succeeds
    const planOk = await fetch(`${base}/api/plans/${pendingPlan.id}/resolve`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ decision: "approved", permissionMode: "accept-edits" }),
    });
    expect(planOk.status).toBe(200);
    expect(resolvePlanSpy).toHaveBeenCalledWith({
      approvalId: pendingPlan.id,
      decision: "approved",
      permissionMode: "accept-edits",
    });

    // Enabling allowRemoteFullAccess permits full-access patch & plan resolve
    srv.setAllowRemoteFullAccess(true);
    const allowedPatch = await fetch(`${base}/api/sessions/${currentSession.id}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ permissionMode: "full-access" }),
    });
    expect(allowedPatch.status).toBe(200);

    // Read-only Diff endpoint returns branch & truncates oversized diffs; rollback route is NOT exposed
    const diffRes = await fetch(`${base}/api/sessions/${currentSession.id}/diff`, {
      headers: authHeaders,
    });
    expect(diffRes.status).toBe(200);
    const diffBody = (await diffRes.json()) as {
      status: { branch: string };
      entries: Array<{ relPath: string; diff: string }>;
    };
    expect(diffBody.status.branch).toBe("main");
    expect(diffBody.entries[0]?.diff).toContain("[truncated for mobile view]");

    const rollbackRes = await fetch(`${base}/api/sessions/${currentSession.id}/rollback`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(rollbackRes.status).toBe(404);
  });

  it("serves PWA manifest, SVG icon, fragment-based QR URL, fallback landing page & live device online status", async () => {
    const srv = new LanWebUiServer({
      preferMobileWebDist: false,
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    // PWA Manifest & Icon
    const manifestRes = await fetch(`${base}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as {
      display: string;
      icons: Array<{ src: string }>;
    };
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons[0]?.src).toBe("/icon.svg");

    const iconRes = await fetch(`${base}/icon.svg`);
    expect(iconRes.status).toBe(200);
    expect(await iconRes.text()).toContain("<svg ");

    // Fallback landing page includes PWA manifest link, build instructions, RPC hints & strict zero-script baseline
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain('rel="manifest"');
    expect(html).toContain("pnpm --filter @agy-desktop/mobile build");
    expect(html).toContain("/api/rpc");
    expect(html).toContain("/desktop/");
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain("allow-same-origin");

    // Live SSE connection updates activeConnections and paired device online presence
    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "iPad Air" }),
    });
    const { token, device } = (await pairRes.json()) as { token: string; device: { id: string } };
    const ticketRes = await fetch(`${base}/api/events/ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { ticket } = (await ticketRes.json()) as { ticket: string };

    const ctrl = new AbortController();
    const sseRes = await fetch(`${base}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: ctrl.signal,
    });
    expect(sseRes.status).toBe(200);

    const liveStatus = srv.getStatus();
    expect(liveStatus.activeConnections).toBe(1);
    const matchedDev = liveStatus.pairedDevices.find((d) => d.id === device.id);
    expect(matchedDev?.online).toBe(true);
    expect(matchedDev?.connectedCount).toBe(1);
    ctrl.abort();
  });

  it("classifies LAN vs Tailscale 100.64.0.0/10 addresses and degrades CloudflareTunnelController gracefully", async () => {
    expect(isLanIpv4("192.168.1.50")).toBe(true);
    expect(isLanIpv4("10.0.0.8")).toBe(true);
    expect(isLanIpv4("172.16.4.2")).toBe(true);
    expect(isLanIpv4("172.31.255.1")).toBe(true);
    expect(isLanIpv4("172.32.0.1")).toBe(false);

    expect(isTailscaleIpv4("100.64.0.1")).toBe(true);
    expect(isTailscaleIpv4("100.100.12.34")).toBe(true);
    expect(isTailscaleIpv4("100.127.255.254")).toBe(true);
    expect(isTailscaleIpv4("100.63.0.1")).toBe(false);
    expect(isTailscaleIpv4("100.128.0.1")).toBe(false);

    const fakeIfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = {
      lo: [
        {
          address: "127.0.0.1",
          netmask: "255.0.0.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: true,
          cidr: "127.0.0.1/8",
        },
      ],
      eth0: [
        {
          address: "192.168.10.22",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "aa:bb:cc:dd:ee:ff",
          internal: false,
          cidr: "192.168.10.22/24",
        },
        {
          address: "169.254.12.34",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "aa:bb:cc:dd:ee:ff",
          internal: false,
          cidr: "169.254.12.34/16",
        },
      ],
      tailscale0: [
        {
          address: "100.88.12.9",
          netmask: "255.192.0.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "100.88.12.9/10",
        },
      ],
      "VMware Network Adapter VMnet1": [
        {
          address: "192.168.146.1",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:50:56:c0:00:01",
          internal: false,
          cidr: "192.168.146.1/24",
        },
      ],
      "VMware Network Adapter VMnet8": [
        {
          address: "192.168.64.1",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:50:56:c0:00:08",
          internal: false,
          cidr: "192.168.64.1/24",
        },
      ],
      "vEthernet (Default Switch)": [
        {
          address: "172.17.160.1",
          netmask: "255.255.240.0",
          family: "IPv4",
          mac: "00:15:5d:01:02:03",
          internal: false,
          cidr: "172.17.160.1/20",
        },
      ],
      "vEthernet (WSL)": [
        {
          address: "172.26.0.1",
          netmask: "255.255.240.0",
          family: "IPv4",
          mac: "00:15:5d:01:02:04",
          internal: false,
          cidr: "172.26.0.1/20",
        },
      ],
      vboxnet0: [
        {
          address: "192.168.56.1",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "0a:00:27:00:00:00",
          internal: false,
          cidr: "192.168.56.1/24",
        },
      ],
      docker0: [
        {
          address: "172.17.0.1",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "02:42:ac:11:00:01",
          internal: false,
          cidr: "172.17.0.1/16",
        },
      ],
      Mihomo: [
        {
          address: "198.18.0.1",
          netmask: "255.255.0.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "198.18.0.1/16",
        },
      ],
    };

    const classified = classifyNetworkAddresses(fakeIfaces);
    expect(classified.lanIps).toEqual(["192.168.10.22"]);
    expect(classified.tailscaleIps).toEqual(["100.88.12.9"]);
    expect(classified.otherIps).toEqual([]);

    // Tailscale CLI detection & fallback
    const tsFromCli = await detectTailscaleInfo({
      force: true,
      interfaces: fakeIfaces,
      execText: async () => ({
        stdout: JSON.stringify({
          BackendState: "Running",
          Self: {
            DNSName: "devbox.tail999.ts.net.",
            TailscaleIPs: ["100.88.12.9"],
          },
        }),
      }),
    });
    expect(tsFromCli).toEqual({
      installed: true,
      connected: true,
      ip: "100.88.12.9",
      magicDnsName: "devbox.tail999.ts.net",
    });

    const tsFallback = await detectTailscaleInfo({
      force: true,
      interfaces: fakeIfaces,
      execText: async () => {
        throw new Error("ENOENT");
      },
    });
    expect(tsFallback.installed).toBe(false);
    expect(tsFallback.connected).toBe(true);
    expect(tsFallback.ip).toBe("100.88.12.9");

    // Cloudflare URL extractor
    expect(extractTryCloudflareUrl("INF | https://shiny-otter-42.trycloudflare.com |")).toBe(
      "https://shiny-otter-42.trycloudflare.com",
    );

    // Unavailable cloudflared degrades cleanly without throwing
    const missingTunnel = new CloudflareTunnelController({
      probeFn: async () => ({ available: false }),
    });
    const unavailableState = await missingTunnel.start(39393);
    expect(unavailableState.status).toBe("unavailable");
    expect(unavailableState.available).toBe(false);
    expect(unavailableState.publicUrl).toBeNull();

    // Mock working cloudflared populates Host allowlist and rotates pairing code on stop
    const killSpy = vi.fn();
    const fakeTunnel = new CloudflareTunnelController({
      probeFn: async () => ({ available: true, version: "2026.1.0" }),
      spawnFn: () => {
        const proc = new EventEmitter() as unknown as import("node:child_process").ChildProcess;
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        Object.assign(proc, {
          stdout,
          stderr,
          killed: false,
          exitCode: null,
          signalCode: null,
          kill: () => {
            killSpy();
            (proc as unknown as { killed: boolean }).killed = true;
            proc.emit("exit", 0, "SIGTERM");
            return true;
          },
        });
        setTimeout(() => {
          stderr.write(
            "2026-11-29 INF +------------------------------------------------------------+\n",
          );
          stderr.write(
            "2026-11-29 INF |  https://agy-demo-99.trycloudflare.com                     |\n",
          );
        }, 15);
        return proc;
      },
    });

    const srv = new LanWebUiServer({
      tunnelController: fakeTunnel,
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });
    activeServers.push(srv);
    const started = await srv.start(0);
    const codeBeforeTunnel = started.pairingCode;

    const withTunnel = await srv.startTunnel();
    expect(withTunnel.tunnel?.status).toBe("running");
    expect(withTunnel.tunnel?.publicUrl).toBe("https://agy-demo-99.trycloudflare.com");
    expect(withTunnel.selectedQrUrl).toBe("https://agy-demo-99.trycloudflare.com");

    // Public tunnel hostname is accepted in Host allowlist while running
    const tunnelHostReq = await rawHttpRequest({
      port: started.port,
      path: "/api/sessions",
      headers: { Host: "agy-demo-99.trycloudflare.com" },
    });
    // Should pass Host allowlist and hit 401 Unauthorized (not 403 Untrusted Host)
    expect(tunnelHostReq.status).toBe(401);

    // Stopping tunnel terminates child process, rotates pairing code, and removes Host allowlist entry
    const afterStop = await srv.stopTunnel();
    expect(killSpy).toHaveBeenCalled();
    expect(afterStop.tunnel?.status).toBe("stopped");
    expect(afterStop.pairingCode).not.toBe(codeBeforeTunnel);

    const staleTunnelHostReq = await rawHttpRequest({
      port: started.port,
      path: "/api/sessions",
      headers: { Host: "agy-demo-99.trycloudflare.com" },
    });
    expect(staleTunnelHostReq.status).toBe(403);
  });

  it("hardens Host parsing (userinfo/port), Referer CSRF fallback, malformed encoding/JSON status codes, concurrent approval locking (409), and Tunnel IP/Secure isolation", async () => {
    let createdPermissionMode: string | undefined;
    let releasePlanResolve: (() => void) | null = null;
    const resolvePlanSpy = vi.fn(
      async (input: {
        approvalId: string;
        decision: "approved" | "rejected";
        permissionMode?: "ask" | "accept-edits" | "auto" | "full-access";
      }) => {
        await new Promise<void>((resolve) => {
          releasePlanResolve = resolve;
        });
        return makePlan({
          id: input.approvalId,
          status: input.decision,
          approvedPermissionMode: input.permissionMode ?? null,
          resolvedAt: Date.now(),
        });
      },
    );

    const fakeTunnel = new CloudflareTunnelController({
      probeFn: async () => ({ available: true, version: "2026.2.0" }),
      spawnFn: () => {
        const proc = new EventEmitter() as unknown as import("node:child_process").ChildProcess;
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        Object.assign(proc, {
          stdout,
          stderr,
          killed: false,
          exitCode: null,
          signalCode: null,
          kill: () => {
            (proc as unknown as { killed: boolean }).killed = true;
            proc.emit("exit", 0, "SIGTERM");
            return true;
          },
        });
        // Split the public URL across 3 separate stderr chunks to verify cross-chunk buffering
        setTimeout(() => stderr.write("INF | https://split-"), 10);
        setTimeout(() => stderr.write("chunk-77.trycloud"), 20);
        setTimeout(() => stderr.write("flare.com |\n"), 30);
        return proc;
      },
    });

    const srv = new LanWebUiServer({
      tunnelController: fakeTunnel,
      listSessions: async () => [makeSession()],
      getSessionTranscript: async () => ({
        session: makeSession(),
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [makePlan()],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      createSession: async (input) => {
        createdPermissionMode = input.permissionMode;
        return makeSession({ permissionMode: input.permissionMode ?? "ask" });
      },
      resolvePlan: resolvePlanSpy,
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    // 1. Forged X-Forwarded-Proto on direct HTTP must NOT set Secure cookie attribute
    const directPair = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Proto": "https",
      },
      body: JSON.stringify({ code: st.pairingCode, label: "LAN Phone" }),
    });
    expect(directPair.status).toBe(200);
    expect(directPair.headers.get("set-cookie") ?? "").not.toContain("; Secure");
    const { token } = (await directPair.json()) as { token: string };

    // 2. Host userinfo bypass & port mismatch MUST be rejected with 403
    const userinfoBypass = await rawHttpRequest({
      port: st.port,
      path: "/api/sessions",
      headers: {
        Host: `evil.com@127.0.0.1:${st.port}`,
        Authorization: `Bearer ${token}`,
      },
    });
    expect(userinfoBypass.status).toBe(403);

    const wrongPortHost = await rawHttpRequest({
      port: st.port,
      path: "/api/sessions",
      headers: {
        Host: `127.0.0.1:${st.port === 39393 ? 39394 : 39393}`,
        Authorization: `Bearer ${token}`,
      },
    });
    expect(wrongPortHost.status).toBe(403);

    // 3. Cross-origin Referer (without Origin) on write request is rejected with 403
    const badReferer = await rawHttpRequest({
      port: st.port,
      method: "POST",
      path: "/api/sessions",
      headers: {
        Host: `127.0.0.1:${st.port}`,
        Referer: "https://evil.example/page",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ projectId: null }),
    });
    expect(badReferer.status).toBe(403);

    // 4. Malformed URL encoding & invalid JSON return 400 (not 500), oversized body returns 413
    const badEncoding = await rawHttpRequest({
      port: st.port,
      path: "/api/sessions/%E0%A4%A/transcript",
      headers: {
        Host: `127.0.0.1:${st.port}`,
        Authorization: `Bearer ${token}`,
      },
    });
    expect(badEncoding.status).toBe(400);

    const badJson = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: "{not-json",
    });
    expect(badJson.status).toBe(400);

    // 5. POST /api/sessions without permissionMode defaults to "ask" when allowRemoteFullAccess=false
    const defaultPermCreate = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ projectId: null, title: "Default Safe Mode" }),
    });
    expect(defaultPermCreate.status).toBe(201);
    expect(createdPermissionMode).toBe("ask");

    // 6. Concurrent plan approvals from two devices: second gets 409 Conflict, delegate invoked once
    const firstResolvePromise = fetch(`${base}/api/plans/plan-race-1/resolve`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ decision: "approved", permissionMode: "accept-edits" }),
    });
    await vi.waitFor(() => {
      expect(releasePlanResolve).not.toBeNull();
    });
    const secondResolveRes = await fetch(`${base}/api/plans/plan-race-1/resolve`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ decision: "approved", permissionMode: "accept-edits" }),
    });
    expect(secondResolveRes.status).toBe(409);
    releasePlanResolve?.();
    const firstResolveRes = await firstResolvePromise;
    expect(firstResolveRes.status).toBe(200);
    expect(resolvePlanSpy).toHaveBeenCalledTimes(1);

    // 7. Split-chunk Cloudflare tunnel startup succeeds & isolates CF-Connecting-IP + Secure cookie
    const tunnelStatus = await srv.startTunnel();
    expect(tunnelStatus.tunnel?.status).toBe("running");
    expect(tunnelStatus.tunnel?.publicUrl).toBe("https://split-chunk-77.trycloudflare.com");

    // Lock out attacker IP via tunnel without blocking another IP
    for (let i = 0; i < 5; i += 1) {
      await rawHttpRequest({
        port: st.port,
        method: "POST",
        path: "/api/pair",
        headers: {
          Host: "split-chunk-77.trycloudflare.com",
          "CF-Connecting-IP": "203.0.113.10",
          "X-Forwarded-Proto": "https",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ code: "000000" }),
      });
    }
    const lockedAttacker = await rawHttpRequest({
      port: st.port,
      method: "POST",
      path: "/api/pair",
      headers: {
        Host: "split-chunk-77.trycloudflare.com",
        "CF-Connecting-IP": "203.0.113.10",
        "X-Forwarded-Proto": "https",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: srv.getStatus().pairingCode }),
    });
    expect(lockedAttacker.status).toBe(429);

    const legitViaTunnel = await rawHttpRequest({
      port: st.port,
      method: "POST",
      path: "/api/pair",
      headers: {
        Host: "split-chunk-77.trycloudflare.com",
        "CF-Connecting-IP": "198.51.100.42",
        "X-Forwarded-Proto": "https",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ code: srv.getStatus().pairingCode, label: "Tunnel iPhone" }),
    });
    expect(legitViaTunnel.status).toBe(200);
    expect(String(legitViaTunnel.headers["set-cookie"] ?? "")).toContain("; Secure");
  });

  it("handles CloudflareTunnelController stop() during pending start() without leaking child process or leaving error state", async () => {
    const killSpy = vi.fn();
    let resolveProbe: ((res: { available: boolean }) => void) | null = null;
    const controller = new CloudflareTunnelController({
      probeFn: () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        }),
      spawnFn: () => {
        const proc = new EventEmitter() as unknown as import("node:child_process").ChildProcess;
        Object.assign(proc, {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          killed: false,
          exitCode: null,
          signalCode: null,
          kill: () => {
            killSpy();
            proc.emit("exit", 0, "SIGTERM");
            return true;
          },
        });
        return proc;
      },
    });

    const startPromise = controller.start(39393);
    await vi.waitFor(() => {
      expect(resolveProbe).not.toBeNull();
    });
    const stopState = await controller.stop();
    expect(stopState.status).toBe("stopped");

    // Probe completes after stop(): controller must NOT spawn cloudflared
    resolveProbe?.({ available: true });
    const settledStart = await startPromise;
    expect(settledStart.status).toBe("stopped");
    expect(killSpy).not.toHaveBeenCalled();
  });

  it("exposes authenticated POST /api/thoughts/translate with input validation, capability flag, and PWA auto-translation", async () => {
    const translateSpy = vi.fn(async (text: string, targetLang?: string) => ({
      text: `[${targetLang ?? "zh-CN"}] 译文:${text.slice(0, 16)}`,
      translated: true,
    }));

    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      translateThought: translateSpy,
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    const rootRes = await fetch(`${base}/`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("content-type")).toContain("text/html");

    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "Android Pixel" }),
    });
    const { token } = (await pairRes.json()) as { token: string };
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // GET /api/status advertises translateThought capability
    const statusRes = await fetch(`${base}/api/status`, { headers });
    const statusBody = (await statusRes.json()) as {
      capabilities: { translateThought: boolean };
    };
    expect(statusBody.capabilities.translateThought).toBe(true);

    // Valid translation request succeeds
    const okRes = await fetch(`${base}/api/thoughts/translate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text: "Analyzing the network topology before applying patches.",
        targetLang: "zh-CN",
      }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { text: string; translated: boolean };
    expect(okBody.translated).toBe(true);
    expect(okBody.text).toContain("[zh-CN]");
    expect(translateSpy).toHaveBeenCalledTimes(1);

    // Empty text & malformed targetLang return 400
    const emptyRes = await fetch(`${base}/api/thoughts/translate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "   " }),
    });
    expect(emptyRes.status).toBe(400);

    const badLangRes = await fetch(`${base}/api/thoughts/translate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "Analyzing code", targetLang: "zh;rm -rf /" }),
    });
    expect(badLangRes.status).toBe(400);
  });

  it("tracks cloud relay mobile clients via forwarded headers, binds SSE presence, and supports disconnecting them", async () => {
    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const creds = srv.getRelayBridgeCredentials();
    expect(creds).not.toBeNull();
    const base = `http://127.0.0.1:${st.port}`;

    // 1. Legacy mobile client without custom X-AGY-Device-* headers (identified by User-Agent + X-Forwarded-For)
    const legacyTicketRes = await fetch(`${base}/api/events/ticket`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "User-Agent": "okhttp/4.12.0 (Android 15)",
        "X-Forwarded-For": "203.0.113.42, 10.0.0.1",
      },
    });
    expect(legacyTicketRes.status).toBe(200);
    const { ticket: legacyTicket } = (await legacyTicketRes.json()) as { ticket: string };

    // Open SSE stream over loopback (simulating RelayTunnelClient)
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${base}/api/events?ticket=${encodeURIComponent(legacyTicket)}`, {
      signal: sseAbort.signal,
    });
    expect(sseRes.status).toBe(200);

    // Wait briefly for initial SSE connected chunk
    const reader = sseRes.body?.getReader();
    expect(reader).toBeDefined();
    const firstChunk = await reader!.read();
    expect(new TextDecoder().decode(firstChunk.value)).toContain("event: connected");

    const statusWithLegacy = srv.getStatus();
    const legacyDev = statusWithLegacy.pairedDevices.find((d) => d.channel === "relay");
    expect(legacyDev).toBeDefined();
    expect(legacyDev?.label).toBe("AGY Android");
    expect(legacyDev?.online).toBe(true);
    expect(legacyDev?.connectedCount).toBe(1);
    // Must preserve real client IP instead of overwriting with loopback 127.0.0.1 on SSE ticket consume
    expect(legacyDev?.lastIp).toBe("203.0.113.42");

    // 2. Modern mobile client with explicit X-AGY-Device-Id keeps stable identity across IP changes
    const explicit1 = await fetch(`${base}/api/status`, {
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "X-AGY-Device-Id": "mob_iphone16pro",
        "X-AGY-Device-Name": "AGY iPhone",
        "X-Forwarded-For": "198.51.100.8",
      },
    });
    expect(explicit1.status).toBe(200);

    const explicit2 = await fetch(`${base}/api/status`, {
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "X-AGY-Device-Id": "mob_iphone16pro",
        "X-AGY-Device-Name": "AGY iPhone",
        "X-Forwarded-For": "198.51.100.99",
      },
    });
    expect(explicit2.status).toBe(200);

    const statusWithBoth = srv.getStatus();
    const relayDevices = statusWithBoth.pairedDevices.filter((d) => d.channel === "relay");
    expect(relayDevices).toHaveLength(2);
    // Online device should sort ahead of offline device
    expect(relayDevices[0]?.id).toBe(legacyDev!.id);
    const iphoneDev = relayDevices.find((d) => d.id === "relay:mob_iphone16pro");
    expect(iphoneDev).toBeDefined();
    expect(iphoneDev?.label).toBe("AGY iPhone");
    expect(iphoneDev?.lastIp).toBe("198.51.100.99");

    // 3. Disconnecting a relay device closes its SSE stream, removes it, and rejects automatic re-creation
    const afterDisconnect = srv.revokeDevice(legacyDev!.id);
    expect(afterDisconnect.pairedDevices.some((d) => d.id === legacyDev!.id)).toBe(false);
    expect(afterDisconnect.activeConnections).toBe(0);

    const revokedLegacyRetry = await fetch(`${base}/api/status`, {
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "User-Agent": "okhttp/4.12.0 (Android 15)",
        "X-Forwarded-For": "203.0.113.42, 10.0.0.1",
      },
    });
    expect(revokedLegacyRetry.status).toBe(401);

    // Other non-revoked relay client still works until revokeAll()
    const stillAllowed = await fetch(`${base}/api/status`, {
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "X-AGY-Device-Id": "mob_iphone16pro",
        "X-AGY-Device-Name": "AGY iPhone",
      },
    });
    expect(stillAllowed.status).toBe(200);

    // revokeAll() blocks all relay clients until desktop explicitly restores access
    srv.revokeAll();
    const afterRevokeAll = await fetch(`${base}/api/status`, {
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "X-AGY-Device-Id": "mob_iphone16pro",
      },
    });
    expect(afterRevokeAll.status).toBe(401);

    srv.restoreRelayDevice();
    const afterRestore = await fetch(`${base}/api/status`, {
      headers: {
        Authorization: `Bearer ${creds!.token}`,
        "X-AGY-Device-Id": "mob_iphone16pro",
      },
    });
    expect(afterRestore.status).toBe(200);

    sseAbort.abort();
    await reader?.cancel().catch(() => {});
  });

  it("exposes authenticated POST /api/voice/transcribe with extended body limit, capability flag, and validation", async () => {
    const transcribeSpy = vi.fn(
      async (input: {
        audioBase64: string;
        mimeType?: string;
        language?: string;
        prompt?: string;
      }) => ({
        text: `已识别(${input.language ?? "default"}): ${input.audioBase64.length} chars`,
        provider: "local:qwen3-asr-0.6b",
      }),
    );

    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      transcribeVoice: transcribeSpy,
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "iPhone Voice" }),
    });
    const { token } = (await pairRes.json()) as { token: string };
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // GET /api/status advertises voiceTranscribe capability
    const statusRes = await fetch(`${base}/api/status`, { headers });
    const statusBody = (await statusRes.json()) as {
      capabilities: { voiceTranscribe: boolean };
    };
    expect(statusBody.capabilities.voiceTranscribe).toBe(true);

    // Payload larger than standard 256KB MAX_BODY_BYTES (e.g. ~400KB base64 WAV) succeeds
    const largeAudioBase64 = "A".repeat(400_000);
    const okRes = await fetch(`${base}/api/voice/transcribe`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        audioBase64: largeAudioBase64,
        mimeType: "audio/wav",
        language: "zh-CN",
        prompt: "React Zustand Capacitor",
      }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { text: string; provider: string };
    expect(okBody.text).toContain("400000 chars");
    expect(okBody.provider).toBe("local:qwen3-asr-0.6b");
    expect(transcribeSpy).toHaveBeenCalledTimes(1);

    // Missing audioBase64 or invalid language return 400
    const emptyRes = await fetch(`${base}/api/voice/transcribe`, {
      method: "POST",
      headers,
      body: JSON.stringify({ audioBase64: "   " }),
    });
    expect(emptyRes.status).toBe(400);

    const badLangRes = await fetch(`${base}/api/voice/transcribe`, {
      method: "POST",
      headers,
      body: JSON.stringify({ audioBase64: "AAAA", language: "zh;rm -rf /" }),
    });
    expect(badLangRes.status).toBe(400);
  });

  it("serves minimal safe fallback REMOTE_SPA_HTML without inline scripts or allow-same-origin", async () => {
    const srv = new LanWebUiServer({
      preferMobileWebDist: false,
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const html = await (await fetch(`http://127.0.0.1:${st.port}/`)).text();

    expect(html).toBe(REMOTE_SPA_HTML);
    expect(html).toContain("pnpm --filter @agy-desktop/mobile build");
    expect(html).toContain("/api/pair");
    expect(html).toContain("/api/rpc");
    expect(html).toContain("/desktop/");
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain("allow-same-origin");
  });

  it("supports remote attachment upload scoped per device, prompt forwarding with attachments, and GET /api/quota", async () => {
    const sendPromptSpy = vi.fn(async (_sid: string, _text: string, _atts?: unknown[]) => ({
      turnId: "t-att",
    }));
    const quotaSpy = vi.fn(async (opts?: { force?: boolean }) => ({
      state: "available" as const,
      authMethod: "oauth-personal" as const,
      profileName: "default",
      credentialSource: "cli",
      summary: opts?.force ? "已强制刷新" : "缓存额度",
      details: "ok",
      checkedAt: Date.now(),
      tierName: "Pro",
      officialQuota: {
        groups: [
          {
            name: "Gemini",
            buckets: [
              {
                id: "g-pro",
                name: "Gemini 3 Pro",
                window: "5h",
                remainingFraction: 0.72,
                resetTime: new Date(Date.now() + 3_600_000).toISOString(),
              },
            ],
          },
        ],
        fetchedAt: Date.now(),
        profileSlug: "default",
      },
    }));

    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: sendPromptSpy,
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      saveRemoteAttachment: async ({ name, mimeType, type }) => ({
        name,
        path: `/tmp/remote-attachments/${name}`,
        mimeType,
        type,
      }),
      getQuotaStatus: quotaSpy,
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    // Pair device A
    const pairA = await (
      await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: st.pairingCode, label: "iPhone A" }),
      })
    ).json();
    const headersA = {
      Authorization: `Bearer ${(pairA as { token: string }).token}`,
      "Content-Type": "application/json",
    };

    // Capabilities include attachments & quota
    const statusBody = (await (
      await fetch(`${base}/api/status`, { headers: headersA })
    ).json()) as {
      capabilities: { attachments: boolean; quota: boolean };
    };
    expect(statusBody.capabilities.attachments).toBe(true);
    expect(statusBody.capabilities.quota).toBe(true);

    // Upload image attachment -> returns opaque id without leaking desktop path
    const uploadRes = await fetch(`${base}/api/attachments/upload`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({
        name: "screen.png",
        mimeType: "image/png",
        type: "image",
        dataBase64: Buffer.from("fake-png-bytes").toString("base64"),
      }),
    });
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as { id: string; name: string; path?: string };
    expect(uploaded.id).toBeTruthy();
    expect(uploaded.path).toBeUndefined();

    // Send prompt with attachmentId (even empty text falls back gracefully)
    const promptRes = await fetch(`${base}/api/sessions/sess-1/prompt`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ text: "", attachmentIds: [uploaded.id] }),
    });
    expect(promptRes.status).toBe(200);
    expect(sendPromptSpy).toHaveBeenCalledTimes(1);
    expect(sendPromptSpy.mock.calls[0]?.[2]).toEqual([
      {
        name: "screen.png",
        path: "/tmp/remote-attachments/screen.png",
        mimeType: "image/png",
        type: "image",
      },
    ]);

    // GET /api/quota and force=1
    const quotaRes = await fetch(`${base}/api/quota?force=1`, { headers: headersA });
    expect(quotaRes.status).toBe(200);
    const quotaJson = (await quotaRes.json()) as { summary: string; tierName: string };
    expect(quotaJson.summary).toBe("已强制刷新");
    expect(quotaJson.tierName).toBe("Pro");
    expect(quotaSpy).toHaveBeenCalledWith({ force: true });
  });

  it("supports session management actions: includeArchived, pin/archive patch, fork, and delete", async () => {
    const baseSess = makeSession({ id: "sess-mgmt-1", title: "原始会话" });
    const archivedSess = makeSession({ id: "sess-mgmt-2", title: "旧归档会话", archived: true });
    const listSpy = vi.fn(async (opts?: { includeArchived?: boolean }) =>
      opts?.includeArchived ? [baseSess, archivedSess] : [baseSess],
    );
    const updateSpy = vi.fn(async (patch: Record<string, unknown>) => ({
      ...baseSess,
      ...patch,
    }));
    const forkSpy = vi.fn(async (sid: string, title?: string) =>
      makeSession({ id: `${sid}-fork`, title: title || "分支会话" }),
    );
    const deleteSpy = vi.fn(async (_sid: string) => {});

    const srv = new LanWebUiServer({
      listSessions: listSpy,
      getSessionTranscript: async () => ({
        session: baseSess,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      updateSession: updateSpy,
      forkSession: forkSpy,
      deleteSession: deleteSpy,
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;
    const pairBody = (await (
      await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: st.pairingCode, label: "iPhone-Mgmt" }),
      })
    ).json()) as { token: string };
    const headers = {
      Authorization: `Bearer ${pairBody.token}`,
      "Content-Type": "application/json",
    };

    const statusRes = await fetch(`${base}/api/status`, { headers });
    const statusJson = (await statusRes.json()) as {
      capabilities: { deleteSession?: boolean; forkSession?: boolean };
    };
    expect(statusJson.capabilities.deleteSession).toBe(true);
    expect(statusJson.capabilities.forkSession).toBe(true);

    // includeArchived=1 forwards option
    const listAllRes = await fetch(`${base}/api/sessions?includeArchived=1`, { headers });
    expect(listAllRes.status).toBe(200);
    const listAll = (await listAllRes.json()) as Array<{ id: string }>;
    expect(listAll.map((s) => s.id)).toEqual(["sess-mgmt-1", "sess-mgmt-2"]);

    // PATCH pinned & archived & title
    const patchRes = await fetch(`${base}/api/sessions/sess-mgmt-1`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ title: "重命名后", pinned: true, archived: true }),
    });
    expect(patchRes.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith({
      id: "sess-mgmt-1",
      title: "重命名后",
      pinned: true,
      archived: true,
    });

    // POST fork
    const forkRes = await fetch(`${base}/api/sessions/sess-mgmt-1/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "实验分支" }),
    });
    expect(forkRes.status).toBe(201);
    const forked = (await forkRes.json()) as { id: string; title: string };
    expect(forked.id).toBe("sess-mgmt-1-fork");
    expect(forked.title).toBe("实验分支");
    expect(forkSpy).toHaveBeenCalledWith("sess-mgmt-1", "实验分支");

    // DELETE session
    const delRes = await fetch(`${base}/api/sessions/sess-mgmt-1`, {
      method: "DELETE",
      headers,
    });
    expect(delRes.status).toBe(200);
    expect(deleteSpy).toHaveBeenCalledWith("sess-mgmt-1");
  });

  it("invokes deleteRemoteAttachment when remote attachment cache exceeds 128 entries and evicts oldest orphans", async () => {
    let seq = 0;
    const deleteAttachmentSpy = vi.fn(async (_filePath: string) => {});
    const sendPromptSpy = vi.fn(async (_sid: string, _text: string, _atts?: unknown[]) => ({
      turnId: "t-evict",
    }));

    const srv = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: sendPromptSpy,
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      saveRemoteAttachment: async ({ name, mimeType, type }) => {
        seq += 1;
        return {
          name,
          path: `/tmp/remote-attachments/evict-${seq}-${name}`,
          mimeType,
          type,
        };
      },
      deleteRemoteAttachment: deleteAttachmentSpy,
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    // 配对 3 台设备分摊 130 次上传，避免触发单设备 60次/10s 写限流
    const pairDevice = async (label: string): Promise<Record<string, string>> => {
      const code = srv.refreshPairingCode().pairingCode;
      const res = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, label }),
      });
      expect(res.status).toBe(200);
      const { token } = (await res.json()) as { token: string };
      return {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      };
    };

    const devices = [
      await pairDevice("iPhone-Evict-1"),
      await pairDevice("iPhone-Evict-2"),
      await pairDevice("iPhone-Evict-3"),
    ];
    const sampleB64 = Buffer.from("tiny-payload").toString("base64");
    const uploadedIds: string[] = [];

    for (let i = 0; i < 130; i += 1) {
      const headers = devices[Math.floor(i / 50)]!;
      const uploadRes = await fetch(`${base}/api/attachments/upload`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: `file-${i + 1}.png`,
          mimeType: "image/png",
          type: "image",
          dataBase64: sampleB64,
        }),
      });
      expect(uploadRes.status).toBe(200);
      const uploaded = (await uploadRes.json()) as { id: string };
      uploadedIds.push(uploaded.id);
      if (i < 128) {
        expect(deleteAttachmentSpy).not.toHaveBeenCalled();
      }
    }

    // 第 129、130 次上传依次淘汰第 1、2 个最老未消费附件
    expect(deleteAttachmentSpy).toHaveBeenCalledTimes(2);
    expect(deleteAttachmentSpy).toHaveBeenNthCalledWith(
      1,
      "/tmp/remote-attachments/evict-1-file-1.png",
    );
    expect(deleteAttachmentSpy).toHaveBeenNthCalledWith(
      2,
      "/tmp/remote-attachments/evict-2-file-2.png",
    );

    // 已被淘汰的第 1 条返回 404 且不会误触发 sendPrompt，仍留在缓存中的第 130 条可正常消费
    const evictedPromptRes = await fetch(`${base}/api/sessions/sess-1/prompt`, {
      method: "POST",
      headers: devices[0]!,
      body: JSON.stringify({ text: "use evicted", attachmentIds: [uploadedIds[0]] }),
    });
    expect(evictedPromptRes.status).toBe(404);
    expect(sendPromptSpy).not.toHaveBeenCalled();

    const activePromptRes = await fetch(`${base}/api/sessions/sess-1/prompt`, {
      method: "POST",
      headers: devices[2]!,
      body: JSON.stringify({ text: "use latest", attachmentIds: [uploadedIds[129]] }),
    });
    expect(activePromptRes.status).toBe(200);
    expect(sendPromptSpy).toHaveBeenLastCalledWith("sess-1", "use latest", [
      {
        name: "file-130.png",
        path: "/tmp/remote-attachments/evict-130-file-130.png",
        mimeType: "image/png",
        type: "image",
      },
    ]);
  });

  it("exposes Top 1-8 remote control endpoints (queue, context/compact, snapshots, todos, files, bg, worktree/commit, preview proxy) with strict security boundaries", async () => {
    // 启动真实本地测试 HTTP 服务器模拟 Dev Preview 上游
    const previewUpstream = http.createServer((req, res) => {
      if (req.url === "/redirect-ext") {
        res.writeHead(302, { Location: "https://evil.example.com/steal" });
        res.end();
        return;
      }
      if (req.url === "/redirect-local") {
        res.writeHead(302, { Location: "/dashboard?tab=1" });
        res.end();
        return;
      }
      if (req.url === "/redirect-loop") {
        res.writeHead(302, { Location: "/redirect-loop" });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<html><body>Preview OK: ${req.url}</body></html>`);
    });
    await new Promise<void>((resolve) => previewUpstream.listen(0, "127.0.0.1", () => resolve()));
    const previewAddr = previewUpstream.address();
    const previewPort = typeof previewAddr === "object" && previewAddr ? previewAddr.port : 0;

    try {
      const sess = makeSession({ id: "sess-top8", title: "Top8 联调会话" });
      const audits: Array<{ action: string; severity?: string }> = [];
      const queueItems = [
        {
          id: "q-1",
          text: "先跑完单测",
          attachments: [],
          createdAt: Date.now() - 2_000,
        },
        {
          id: "q-2",
          text: "顺便检查类型",
          attachments: [],
          createdAt: Date.now() - 1_000,
        },
      ];
      const todos = [
        {
          id: "td-1",
          sessionId: sess.id,
          content: "补齐远程接口",
          status: "in_progress" as const,
          priority: "high" as const,
          sortOrder: 0,
          updatedAt: Date.now(),
        },
      ];
      const removeQueueSpy = vi.fn((_sid: string, _itemId: string) => {});
      const steerQueueSpy = vi.fn(async (_sid: string, _itemId: string) => ({
        ok: true,
        turnId: "turn-steered-1",
      }));
      const searchFilesSpy = vi.fn(async (_sid: string, query: string, limit: number) => ({
        projectPath: "/workspace/agy-desktop",
        files: [`src/${query || "index"}.ts`, `limit-${limit}.ts`],
      }));
      const compactSpy = vi.fn(async (_sid: string, _opts?: { focus?: string }) => ({}));
      const rollbackSpy = vi.fn(async (_sid: string, turnId: string) => ({
        ok: true,
        rolledBackPaths: [`src/${turnId}.ts`],
      }));
      const treeSpy = vi.fn(async (_sid: string, relDir: string, maxDepth: number) => ({
        projectPath: "/workspace/agy-desktop",
        entries: [
          {
            name: relDir || "src",
            relPath: relDir || "src",
            isDir: true,
            children: [{ name: `depth-${maxDepth}.ts`, relPath: "src/a.ts", isDir: false }],
          },
        ],
      }));
      const stopBgSpy = vi.fn(async (_id: string) => {});
      const createWorktreeSpy = vi.fn(
        async (input: { projectId: string; title?: string; baseBranch?: string | null }) =>
          makeSession({
            id: "sess-wt-1",
            projectId: input.projectId,
            title: input.title ?? "WT Session",
            worktreePath: "/workspace/.worktrees/feat-1",
            worktreeBranch: input.baseBranch ?? "feat/mobile-wt",
            worktreeBaseBranch: input.baseBranch ?? "main",
            worktreeStatus: "active",
          }),
      );
      const commitSpy = vi.fn(
        async (_sid: string, _input: { message: string; relPaths?: string[] }) => ({
          ok: true,
          commitHash: "abc1234",
        }),
      );

      const srv = new LanWebUiServer({
        listSessions: async () => [sess],
        getSessionTranscript: async () => ({
          session: sess,
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          queuedPrompts: queueItems,
          todos,
          isRunning: true,
        }),
        sendPrompt: async () => ({ turnId: "t1" }),
        cancelTurn: async () => {},
        respondPermission: async () => {},
        respondAsk: async () => {},
        createSession: async (input) =>
          makeSession({ id: "sess-normal", projectId: input.projectId }),
        getQueuedPrompts: () => queueItems,
        removeQueuedPrompt: removeQueueSpy,
        steerQueuedPrompt: steerQueueSpy,
        searchSessionFiles: searchFilesSpy,
        listSessionSkills: async () => [
          {
            id: "skill-check",
            name: "Trellis Check",
            description: "质量校验",
            scope: "project",
            slug: "trellis-check",
          },
        ],
        compactSession: compactSpy,
        listSessionSnapshots: async () => [
          {
            id: "snap-1",
            sessionId: sess.id,
            turnId: "turn-1",
            relPath: "src/app.ts",
            op: "modified",
            preHash: "h1",
            postHash: "h2",
            preBlobOid: "b1",
            diffHunks: ["@@ -1 +1 @@"],
            rolledBack: false,
            createdAt: Date.now(),
          },
        ],
        rollbackSessionTurn: rollbackSpy,
        listSessionTodos: async () => todos,
        listSessionFileTree: treeSpy,
        readSessionFile: async (_sid, _relPath) => ({
          content: "a".repeat(205_000),
          truncated: false,
          byteLength: 205_000,
        }),
        listBgProcesses: async (_sid, opts) => [
          {
            id: opts?.all ? "bg-all" : "bg-1",
            sessionId: sess.id,
            command: "pnpm dev",
            cwd: "/workspace/agy-desktop",
            status: "running",
            exitCode: null,
            startedAt: Date.now(),
            endedAt: null,
            outputBytes: 128_000,
          },
        ],
        getBgProcessOutput: async () => ({
          output: `START_${"x".repeat(125_000)}_TAIL_END`,
          truncated: false,
        }),
        stopBgProcess: stopBgSpy,
        probeProjectWorktree: async (projectId) =>
          projectId === "proj-1"
            ? {
                isGitRepo: true,
                hasCommits: true,
                isDetachedHead: false,
                isDirty: false,
                currentBranch: "main",
                canCreate: true,
                reason: null,
              }
            : null,
        createWorktreeSession: createWorktreeSpy,
        commitSessionChanges: commitSpy,
        listPreviewTargets: async () => [
          {
            id: "tab:1",
            title: "Vite Dev",
            url: `http://127.0.0.1:${previewPort}/`,
            port: previewPort,
            path: "/",
            source: "preview_tab",
          },
        ],
        onAudit: (action, _summary, _detail, severity) => {
          audits.push({ action, severity });
        },
      });
      activeServers.push(srv);
      srv.setAllowRemoteFullAccess(true);
      const st = await srv.start(0);
      const base = `http://127.0.0.1:${st.port}`;

      const pairJson = (await (
        await fetch(`${base}/api/pair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: st.pairingCode, label: "iPhone Top8" }),
        })
      ).json()) as { token: string };
      const headers = {
        Authorization: `Bearer ${pairJson.token}`,
        "Content-Type": "application/json",
      };

      // 0. /api/status exposes all new capability flags
      const statusBody = (await (await fetch(`${base}/api/status`, { headers })).json()) as {
        capabilities: Record<string, boolean>;
      };
      for (const cap of [
        "promptQueue",
        "contextPicker",
        "compact",
        "snapshots",
        "todos",
        "files",
        "bgProcesses",
        "worktree",
        "gitCommit",
        "preview",
      ]) {
        expect(statusBody.capabilities[cap]).toBe(true);
      }

      // 1. Prompt Queue & Mid-Turn Steer + transcript inline fields
      const trBody = (await (
        await fetch(`${base}/api/sessions/${sess.id}/transcript`, { headers })
      ).json()) as { queuedPrompts: unknown[]; todos: unknown[] };
      expect(trBody.queuedPrompts).toHaveLength(2);
      expect(trBody.todos).toHaveLength(1);

      const queueBody = (await (
        await fetch(`${base}/api/sessions/${sess.id}/queue`, { headers })
      ).json()) as { queue: Array<{ id: string }> };
      expect(queueBody.queue.map((q) => q.id)).toEqual(["q-1", "q-2"]);

      const delQueueRes = await fetch(`${base}/api/sessions/${sess.id}/queue/q-1`, {
        method: "DELETE",
        headers,
      });
      expect(delQueueRes.status).toBe(200);
      expect(removeQueueSpy).toHaveBeenCalledWith(sess.id, "q-1");

      const steerRes = await fetch(`${base}/api/sessions/${sess.id}/queue/q-2/steer`, {
        method: "POST",
        headers,
      });
      expect(steerRes.status).toBe(200);
      expect(await steerRes.json()).toMatchObject({ ok: true, turnId: "turn-steered-1" });
      expect(steerQueueSpy).toHaveBeenCalledWith(sess.id, "q-2");

      // 2. @File search (limit clamped to 50), Skills, /compact
      const searchRes = await fetch(
        `${base}/api/sessions/${sess.id}/files/search?q=app&limit=999`,
        { headers },
      );
      expect(searchRes.status).toBe(200);
      expect(searchFilesSpy).toHaveBeenCalledWith(sess.id, "app", 50);

      const skillsBody = (await (
        await fetch(`${base}/api/sessions/${sess.id}/skills`, { headers })
      ).json()) as { skills: Array<{ id: string; slug?: string }> };
      expect(skillsBody.skills).toHaveLength(1);
      expect(skillsBody.skills[0]?.slug).toBe("trellis-check");

      const compactRes = await fetch(`${base}/api/sessions/${sess.id}/compact`, {
        method: "POST",
        headers,
        body: JSON.stringify({ focus: "保留最新测试上下文" }),
      });
      expect(compactRes.status).toBe(200);
      expect(compactSpy).toHaveBeenCalledWith(sess.id, { focus: "保留最新测试上下文" });

      // 3. Snapshots & Rollback
      const snapsBody = (await (
        await fetch(`${base}/api/sessions/${sess.id}/snapshots`, { headers })
      ).json()) as { snapshots: Array<{ id: string }> };
      expect(snapsBody.snapshots).toHaveLength(1);

      const rollbackRes = await fetch(`${base}/api/sessions/${sess.id}/snapshots/turn-1/rollback`, {
        method: "POST",
        headers,
      });
      expect(rollbackRes.status).toBe(200);
      expect(await rollbackRes.json()).toEqual({ ok: true, rolledBackPaths: ["src/turn-1.ts"] });
      expect(rollbackSpy).toHaveBeenCalledWith(sess.id, "turn-1");
      expect(
        audits.some((a) => a.action === "lan.snapshot_rollback" && a.severity === "warn"),
      ).toBe(true);

      // 4. Todos
      const todosBody = (await (
        await fetch(`${base}/api/sessions/${sess.id}/todos`, { headers })
      ).json()) as { todos: Array<{ id: string }> };
      expect(todosBody.todos.map((t) => t.id)).toEqual(["td-1"]);

      // 5. Read-only File Tree & File Read (path traversal blocked, depth clamped, content truncated)
      const treeRes = await fetch(`${base}/api/sessions/${sess.id}/files/tree?dir=src&depth=99`, {
        headers,
      });
      expect(treeRes.status).toBe(200);
      expect(treeSpy).toHaveBeenCalledWith(sess.id, "src", 3);

      const badTreeRes = await fetch(`${base}/api/sessions/${sess.id}/files/tree?dir=../etc`, {
        headers,
      });
      expect(badTreeRes.status).toBe(400);

      for (const unsafePath of ["../../secret.env", "/etc/passwd", "C:\\Windows\\win.ini", ""]) {
        const badReadRes = await fetch(
          `${base}/api/sessions/${sess.id}/files/read?path=${encodeURIComponent(unsafePath)}`,
          { headers },
        );
        expect(badReadRes.status).toBe(400);
      }

      const readRes = await fetch(`${base}/api/sessions/${sess.id}/files/read?path=src/index.ts`, {
        headers,
      });
      expect(readRes.status).toBe(200);
      const readJson = (await readRes.json()) as {
        path: string;
        content: string;
        truncated: boolean;
        language?: string;
      };
      expect(readJson.path).toBe("src/index.ts");
      expect(readJson.content.length).toBe(200_000);
      expect(readJson.truncated).toBe(true);
      expect(readJson.language).toBe("typescript");

      // 6. Background Processes list, tail-truncated output & stop
      const bgRes = await fetch(`${base}/api/sessions/${sess.id}/bg?all=1`, { headers });
      expect(bgRes.status).toBe(200);
      expect(((await bgRes.json()) as { processes: Array<{ id: string }> }).processes[0]?.id).toBe(
        "bg-all",
      );

      const bgOutRes = await fetch(`${base}/api/bg/bg-1/output`, { headers });
      expect(bgOutRes.status).toBe(200);
      const bgOutJson = (await bgOutRes.json()) as {
        id: string;
        output: string;
        truncated: boolean;
      };
      expect(bgOutJson.id).toBe("bg-1");
      expect(bgOutJson.output.length).toBe(120_000);
      expect(bgOutJson.output.endsWith("_TAIL_END")).toBe(true);
      expect(bgOutJson.truncated).toBe(true);

      const bgStopRes = await fetch(`${base}/api/bg/bg-1/stop`, { method: "POST", headers });
      expect(bgStopRes.status).toBe(200);
      expect(stopBgSpy).toHaveBeenCalledWith("bg-1");

      // 7. Worktree probe / create & Git commit validation
      const probeOk = await fetch(`${base}/api/projects/proj-1/worktree/probe`, { headers });
      expect(probeOk.status).toBe(200);
      expect(((await probeOk.json()) as { canCreate: boolean }).canCreate).toBe(true);

      const probeMissing = await fetch(`${base}/api/projects/missing/worktree/probe`, { headers });
      expect(probeMissing.status).toBe(404);

      const wtNoProj = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers,
        body: JSON.stringify({ worktree: true }),
      });
      expect(wtNoProj.status).toBe(400);

      const wtCreatedRes = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          projectId: "proj-1",
          title: "隔离开发",
          worktree: true,
          worktreeBranch: "main",
        }),
      });
      expect(wtCreatedRes.status).toBe(201);
      expect(createWorktreeSpy).toHaveBeenCalledTimes(1);
      expect(((await wtCreatedRes.json()) as Session).worktreePath).toBe(
        "/workspace/.worktrees/feat-1",
      );

      const emptyCommit = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "   " }),
      });
      expect(emptyCommit.status).toBe(400);

      const longCommit = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "x".repeat(501) }),
      });
      expect(longCommit.status).toBe(400);

      const traversalCommit = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "fix", relPaths: ["../evil.ts"] }),
      });
      expect(traversalCommit.status).toBe(400);

      const okCommit = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "feat: mobile remote api", relPaths: ["src/app.ts"] }),
      });
      expect(okCommit.status).toBe(200);
      expect(await okCommit.json()).toEqual({ ok: true, commitHash: "abc1234" });
      expect(commitSpy).toHaveBeenCalledWith(sess.id, {
        message: "feat: mobile remote api",
        relPaths: ["src/app.ts"],
      });

      // 8. Local Dev Preview Discovery & SSRF-protected Proxy (port allowlist, ticket auth, redirect block)
      const beforeDiscoveryProxy = await fetch(`${base}/api/preview/proxy/${previewPort}/`, {
        headers,
      });
      expect(beforeDiscoveryProxy.status).toBe(403);
      expect(audits.some((a) => a.action === "lan.preview_port_blocked")).toBe(true);

      const lowPortProxy = await fetch(`${base}/api/preview/proxy/22/`, { headers });
      expect(lowPortProxy.status).toBe(403);

      const targetsRes = await fetch(`${base}/api/sessions/${sess.id}/preview/targets`, {
        headers,
      });
      expect(targetsRes.status).toBe(200);
      const targetsJson = (await targetsRes.json()) as {
        targets: Array<{ port: number; source: string }>;
      };
      expect(targetsJson.targets).toHaveLength(1);
      expect(targetsJson.targets[0]?.port).toBe(previewPort);

      // Bearer auth proxy succeeds with strict sandbox CSP (no allow-same-origin)
      const proxyOk = await fetch(`${base}/api/preview/proxy/${previewPort}/hello?foo=bar`, {
        headers,
      });
      expect(proxyOk.status).toBe(200);
      expect(proxyOk.headers.get("content-type")).toContain("text/html");
      const proxyCsp = proxyOk.headers.get("content-security-policy") ?? "";
      expect(proxyCsp).toContain("sandbox allow-scripts allow-forms");
      expect(proxyCsp).not.toContain("allow-same-origin");
      expect(await proxyOk.text()).toContain("Preview OK: /hello?foo=bar");

      // Cookie-only auth MUST be rejected on /api/preview/proxy/
      const cookieOnlyProxy = await fetch(`${base}/api/preview/proxy/${previewPort}/hello`, {
        headers: { Cookie: `agy_remote_session=${pairJson.token}` },
      });
      expect(cookieOnlyProxy.status).toBe(401);

      // Single-use ticket auth proxy succeeds & strips ?ticket= before forwarding upstream
      const tktJson = (await (
        await fetch(`${base}/api/events/ticket`, { method: "POST", headers })
      ).json()) as { ticket: string };
      const proxyTicketOk = await fetch(
        `${base}/api/preview/proxy/${previewPort}/page?ticket=${encodeURIComponent(tktJson.ticket)}&v=2`,
      );
      expect(proxyTicketOk.status).toBe(200);
      const ticketHtml = await proxyTicketOk.text();
      expect(ticketHtml).toContain("Preview OK: /page?v=2");
      expect(ticketHtml).not.toContain(tktJson.ticket);

      // Non-GET blocked with 405
      const postProxy = await fetch(`${base}/api/preview/proxy/${previewPort}/`, {
        method: "POST",
        headers,
      });
      expect(postProxy.status).toBe(405);

      // Redirect to external host blocked with 502; same-port local redirect followed internally on server
      const extRedirect = await fetch(`${base}/api/preview/proxy/${previewPort}/redirect-ext`, {
        headers,
        redirect: "manual",
      });
      expect(extRedirect.status).toBe(502);

      const localRedirect = await fetch(`${base}/api/preview/proxy/${previewPort}/redirect-local`, {
        headers,
        redirect: "manual",
      });
      expect(localRedirect.status).toBe(200);
      expect(await localRedirect.text()).toContain("Preview OK: /dashboard?tab=1");

      // Exceeding max internal redirect hops returns 502
      const loopRedirect = await fetch(`${base}/api/preview/proxy/${previewPort}/redirect-loop`, {
        headers,
        redirect: "manual",
      });
      expect(loopRedirect.status).toBe(502);
    } finally {
      await new Promise<void>((resolve) => previewUpstream.close(() => resolve()));
    }
  });

  it("enforces review hardening: worktreeBranch validation, .git blocking, snapshot ownership & session mutex, preview port TTL merge & boundPort exclusion", async () => {
    const startMockUpstream = async (tag: string) => {
      const server = http.createServer((req, res) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<html><body>${tag}:${req.url}</body></html>`);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      return { server, port };
    };

    const up1 = await startMockUpstream("UP1");
    const up2 = await startMockUpstream("UP2");
    try {
      const sess = makeSession({ id: "sess-hardening", title: "安全加固回归" });
      let previewPhase = 1;
      let serverBoundPort = 0;

      let releaseRollback: (() => void) | null = null;
      const rollbackSpy = vi.fn(
        async (_sid: string, _turnId: string) =>
          await new Promise<{ ok: boolean; rolledBackPaths: string[] }>((resolve) => {
            releaseRollback = () => resolve({ ok: true, rolledBackPaths: ["src/a.ts"] });
          }),
      );
      const commitSpy = vi.fn(async (_sid: string, _input: { message: string }) => ({
        ok: true,
        commitHash: "beef123",
      }));
      const createWorktreeSpy = vi.fn(
        async (input: { projectId: string; title?: string; baseBranch?: string | null }) =>
          makeSession({
            id: "sess-wt-valid",
            projectId: input.projectId,
            title: input.title ?? "WT",
            worktreeBranch: input.baseBranch ?? "feat/ok",
          }),
      );

      const srv = new LanWebUiServer({
        listSessions: async () => [sess],
        getSessionTranscript: async () => ({
          session: sess,
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        }),
        sendPrompt: async () => ({ turnId: "t1" }),
        cancelTurn: async () => {},
        respondPermission: async () => {},
        respondAsk: async () => {},
        createSession: async (input) =>
          makeSession({ id: "sess-normal", projectId: input.projectId }),
        createWorktreeSession: createWorktreeSpy,
        listSessionSnapshots: async () => [
          {
            id: "snap-owned",
            sessionId: sess.id,
            turnId: "turn-owned",
            relPath: "src/a.ts",
            op: "modified",
            preHash: "h1",
            postHash: "h2",
            preBlobOid: "b1",
            diffHunks: [],
            rolledBack: false,
            createdAt: Date.now(),
          },
        ],
        rollbackSessionTurn: rollbackSpy,
        commitSessionChanges: commitSpy,
        listSessionFileTree: async () => ({ projectPath: "/repo", entries: [] }),
        readSessionFile: async () => ({ content: "ok", truncated: false, byteLength: 2 }),
        listPreviewTargets: async () =>
          previewPhase === 1
            ? [
                {
                  id: "t1",
                  title: "Dev1",
                  url: `http://127.0.0.1:${up1.port}/`,
                  port: up1.port,
                  path: "/",
                  source: "preview_tab",
                },
                {
                  id: "self",
                  title: "Self LAN Server",
                  url: `http://127.0.0.1:${serverBoundPort}/`,
                  port: serverBoundPort,
                  path: "/",
                  source: "bg_process",
                },
              ]
            : [
                {
                  id: "t2",
                  title: "Dev2",
                  url: `http://127.0.0.1:${up2.port}/`,
                  port: up2.port,
                  path: "/",
                  source: "preview_tab",
                },
              ],
      });
      activeServers.push(srv);
      srv.setAllowRemoteFullAccess(true);
      const st = await srv.start(0);
      serverBoundPort = st.port;
      const base = `http://127.0.0.1:${st.port}`;

      const pairJson = (await (
        await fetch(`${base}/api/pair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: st.pairingCode, label: "iPhone Harden" }),
        })
      ).json()) as { token: string };
      const headers = {
        Authorization: `Bearer ${pairJson.token}`,
        "Content-Type": "application/json",
      };

      // 1. Strict worktreeBranch validation rejects git option injection & illegal ref names
      for (const badBranch of [
        "--orphan",
        "-f",
        "feat..bad",
        "a.lock",
        "/lead",
        "bad name",
        "a@{1}",
      ]) {
        const res = await fetch(`${base}/api/sessions`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            projectId: "proj-1",
            worktree: true,
            worktreeBranch: badBranch,
          }),
        });
        expect(res.status, `branch ${badBranch} should be rejected`).toBe(400);
      }
      const okBranchRes = await fetch(`${base}/api/sessions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          projectId: "proj-1",
          worktree: true,
          worktreeBranch: "feat/mobile-v2",
        }),
      });
      expect(okBranchRes.status).toBe(201);
      expect(createWorktreeSpy).toHaveBeenCalledTimes(1);

      // 2. .git metadata path segment blocked (case-insensitive) in files/read and files/tree
      for (const gitPath of [".git/config", ".GIT/HEAD", "sub/.git/index", ".git"]) {
        const readRes = await fetch(
          `${base}/api/sessions/${sess.id}/files/read?path=${encodeURIComponent(gitPath)}`,
          { headers },
        );
        expect(readRes.status, `read ${gitPath} should be 403`).toBe(403);
      }
      const gitTreeRes = await fetch(`${base}/api/sessions/${sess.id}/files/tree?dir=.git`, {
        headers,
      });
      expect(gitTreeRes.status).toBe(403);

      // 3. Snapshot rollback turn ownership check -> 404 for foreign turnId
      const foreignRollback = await fetch(
        `${base}/api/sessions/${sess.id}/snapshots/turn-foreign/rollback`,
        { method: "POST", headers },
      );
      expect(foreignRollback.status).toBe(404);
      expect(rollbackSpy).not.toHaveBeenCalled();

      // 4. Session-level mutex rejects concurrent rollback / git commit with 409
      const inFlightRollback = fetch(
        `${base}/api/sessions/${sess.id}/snapshots/turn-owned/rollback`,
        { method: "POST", headers },
      );
      // Wait until rollbackSpy enters
      await vi.waitFor(() => expect(rollbackSpy).toHaveBeenCalledTimes(1));

      const concurrentCommit = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "concurrent commit" }),
      });
      expect(concurrentCommit.status).toBe(409);
      expect(commitSpy).not.toHaveBeenCalled();

      releaseRollback!();
      const firstRollbackRes = await inFlightRollback;
      expect(firstRollbackRes.status).toBe(200);

      // After mutex releases, git commit succeeds
      const afterCommit = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: "after mutex release" }),
      });
      expect(afterCommit.status).toBe(200);
      expect(commitSpy).toHaveBeenCalledTimes(1);

      // 5. Preview port allowlist filters boundPort and merges/retains previous ports on refresh
      const phase1Targets = (await (
        await fetch(`${base}/api/sessions/${sess.id}/preview/targets`, { headers })
      ).json()) as { targets: Array<{ port: number }> };
      expect(phase1Targets.targets.map((t) => t.port)).toEqual([up1.port]);

      const selfProxyRes = await fetch(`${base}/api/preview/proxy/${st.port}/`, { headers });
      expect(selfProxyRes.status).toBe(403);

      previewPhase = 2;
      const phase2Targets = (await (
        await fetch(`${base}/api/sessions/${sess.id}/preview/targets`, { headers })
      ).json()) as { targets: Array<{ port: number }> };
      expect(phase2Targets.targets.map((t) => t.port)).toEqual([up2.port]);

      // Old port up1.port remains allowed within TTL alongside new port up2.port
      const up1ProxyRes = await fetch(`${base}/api/preview/proxy/${up1.port}/still-ok`, {
        headers,
      });
      expect(up1ProxyRes.status).toBe(200);
      expect(await up1ProxyRes.text()).toContain("UP1:/still-ok");

      const up2ProxyRes = await fetch(`${base}/api/preview/proxy/${up2.port}/new-ok`, {
        headers,
      });
      expect(up2ProxyRes.status).toBe(200);
      expect(await up2ProxyRes.text()).toContain("UP2:/new-ok");
    } finally {
      await new Promise<void>((resolve) => up1.server.close(() => resolve()));
      await new Promise<void>((resolve) => up2.server.close(() => resolve()));
    }
  });

  it("exposes unified Control-Plane RPC (GET /api/rpc/methods, POST /api/rpc, SSE rpc_event) with strict remote access control", async () => {
    const audits: Array<{ action: string; summary: string; detail?: Record<string, unknown> }> = [];
    const srv = new LanWebUiServer({
      preferMobileWebDist: false,
      allowRemoteFullAccess: false,
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: null,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      onAudit: (action, summary, detail) => {
        audits.push({ action, summary, detail });
      },
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    const pairRes = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: st.pairingCode, label: "RPC Test Client" }),
    });
    expect(pairRes.status).toBe(200);
    const { token } = (await pairRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. Before attaching router: capabilities.unifiedRpc is false and /api/rpc returns 503
    const statusBefore = (await (
      await fetch(`${base}/api/status`, { headers: { Authorization: `Bearer ${token}` } })
    ).json()) as { capabilities: { unifiedRpc: boolean } };
    expect(statusBefore.capabilities.unifiedRpc).toBe(false);

    const unattachedRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "config:get", args: [] }),
    });
    expect(unattachedRes.status).toBe(503);

    // 2. Attach ControlPlaneRouter with read-only, write, and desktop-only methods
    const router = new ControlPlaneRouter();
    router.register("config:get", () => ({ locale: "zh-CN" }));
    router.register("sessions:create", (_ev, title: string) => ({ id: "sess-rpc-1", title }));
    router.register("projects:revealInFolder", () => ({ opened: true }));
    srv.setControlPlaneRouter(router);

    const statusAfter = (await (
      await fetch(`${base}/api/status`, { headers: { Authorization: `Bearer ${token}` } })
    ).json()) as { capabilities: { unifiedRpc: boolean } };
    expect(statusAfter.capabilities.unifiedRpc).toBe(true);

    // 3. GET /api/rpc/methods respects allowRemoteFullAccess=false (read-only whitelist only)
    const methodsReadOnly = (await (
      await fetch(`${base}/api/rpc/methods`, { headers: { Authorization: `Bearer ${token}` } })
    ).json()) as { methods: string[]; allowRemoteFullAccess: boolean };
    expect(methodsReadOnly.allowRemoteFullAccess).toBe(false);
    expect(methodsReadOnly.methods).toEqual(["config:get"]);

    // 4. Read-only RPC succeeds
    const readRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "config:get", args: [] }),
    });
    expect(readRes.status).toBe(200);
    expect(await readRes.json()).toEqual({ ok: true, result: { locale: "zh-CN" } });

    // 5. Write RPC is blocked with 403 and audited when allowRemoteFullAccess=false
    const blockedWriteRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "sessions:create", args: ["New Session"] }),
    });
    expect(blockedWriteRes.status).toBe(403);
    const blockedWriteJson = (await blockedWriteRes.json()) as {
      ok: boolean;
      error: { code: string };
    };
    expect(blockedWriteJson.ok).toBe(false);
    expect(blockedWriteJson.error.code).toBe("REMOTE_READ_ONLY");
    expect(audits.some((a) => a.action === "lan.permission_escalation_blocked")).toBe(true);

    // 6. Enable allowRemoteFullAccess: write RPC succeeds, desktop-only method still blocked (403), unknown returns 404
    srv.setAllowRemoteFullAccess(true, { audit: false });
    const writeRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "sessions:create", args: ["Remote Session"] }),
    });
    expect(writeRes.status).toBe(200);
    expect(await writeRes.json()).toEqual({
      ok: true,
      result: { id: "sess-rpc-1", title: "Remote Session" },
    });

    const desktopOnlyRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "projects:revealInFolder", args: [] }),
    });
    expect(desktopOnlyRes.status).toBe(403);
    expect(((await desktopOnlyRes.json()) as { error: { code: string } }).error.code).toBe(
      "DESKTOP_ONLY_METHOD",
    );

    const missingMethodRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "sessions:doesNotExist", args: [] }),
    });
    expect(missingMethodRes.status).toBe(404);

    // 7. Invalid RPC payload returns 400
    const badReqRes = await fetch(`${base}/api/rpc`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ method: "", args: "not-array" }),
    });
    expect(badReqRes.status).toBe(400);

    // 8. broadcastControlPlaneEvent emits named "rpc_event" over SSE
    const ticketRes = await fetch(`${base}/api/events/ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const ctrl = new AbortController();
    const sseRes = await fetch(`${base}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: ctrl.signal,
    });
    const reader = sseRes.body?.getReader();
    expect(reader).toBeTruthy();
    if (!reader) throw new Error("Expected SSE reader");
    const decoder = new TextDecoder();
    let sseText = "";
    const firstChunk = await reader.read();
    sseText += decoder.decode(firstChunk.value, { stream: true });
    srv.broadcastControlPlaneEvent("agent:event", { type: "turn_started", sessionId: "s1" });
    const secondChunk = await reader.read();
    sseText += decoder.decode(secondChunk.value, { stream: true });
    ctrl.abort();
    expect(sseText).toContain("event: rpc_event");
    expect(sseText).toContain('"channel":"agent:event"');
    expect(sseText).toContain('"turn_started"');
  });

  it("normalizes mixed-case forwarded headers and restricts SSE open path to /api/events in RelayTunnelClient", async () => {
    let seenHeaders: http.IncomingHttpHeaders = {};
    const mockLocal = http.createServer((req, res) => {
      seenHeaders = req.headers;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => mockLocal.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockLocal.address();
    const localPort = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const sentMessages: Array<Record<string, unknown>> = [];
      const fakeSocket = {
        readyState: 1,
        send: (data: string) => {
          sentMessages.push(JSON.parse(data) as Record<string, unknown>);
        },
      };

      const relay = new RelayTunnelClient({
        configPath: `/tmp/agy-relay-test-${Date.now()}.json`,
        ensureLocalBackend: async () => ({ port: localPort, token: "trusted-bridge-token" }),
      });

      // Mixed-case sensitive headers MUST be stripped & overridden
      await (
        relay as unknown as {
          handleTunnelHttpRequest: (socket: unknown, msg: Record<string, unknown>) => Promise<void>;
        }
      ).handleTunnelHttpRequest(fakeSocket, {
        reqId: "req-hdr-1",
        method: "POST",
        path: "/api/status",
        body: JSON.stringify({ ping: 1 }),
        headers: {
          Origin: "https://evil.attacker",
          Referer: "https://evil.attacker/pwn",
          Authorization: "Bearer forged",
          Cookie: "agy_remote_session=forged",
          Host: "evil.attacker:9999",
          "Content-Length": "999999",
          "X-AGY-Device-Id": "mob_1",
        },
      });

      expect(seenHeaders.origin).toBeUndefined();
      expect(seenHeaders.referer).toBeUndefined();
      expect(seenHeaders.cookie).toBeUndefined();
      expect(seenHeaders.authorization).toBe("Bearer trusted-bridge-token");
      expect(seenHeaders.host).toBe(`127.0.0.1:${localPort}`);
      expect(seenHeaders["x-agy-device-id"]).toBe("mob_1");

      // SSE open MUST reject non-/api/events paths & traversal attempts
      for (const badPath of ["/api/status", "/api/preview/proxy/3000/", "/api/events/../status"]) {
        sentMessages.length = 0;
        await (
          relay as unknown as {
            handleTunnelSseOpen: (socket: unknown, msg: Record<string, unknown>) => Promise<void>;
          }
        ).handleTunnelSseOpen(fakeSocket, {
          streamId: "sse-bad",
          path: badPath,
        });
        expect(sentMessages[0]).toMatchObject({
          type: "sse_open_ack",
          streamId: "sse-bad",
          status: 403,
        });
      }
    } finally {
      await new Promise<void>((resolve) => mockLocal.close(() => resolve()));
    }
  });

  it("enforces fail-closed security baseline on compact fallback REMOTE_SPA_HTML", () => {
    expect(REMOTE_SPA_HTML).toContain("<!doctype html>");
    expect(REMOTE_SPA_HTML).toContain("pnpm --filter @agy-desktop/mobile build");
    expect(REMOTE_SPA_HTML).not.toMatch(/<script\b/i);
    expect(REMOTE_SPA_HTML).not.toContain("allow-same-origin");
    expect(REMOTE_SPA_HTML).not.toContain("javascript:");
  });

  it("normalizes Bark endpoints, builds agy://open links, and dispatches push notifications even when sseClients is empty", async () => {
    expect(normalizeBarkEndpoint("https://api.day.app/abcKey123/这里改成你自己的推送内容")).toBe(
      "https://api.day.app/abcKey123",
    );
    expect(normalizeBarkEndpoint("https://bark.example.com/push/myKey456/")).toBe(
      "https://bark.example.com/push/myKey456",
    );
    expect(() => normalizeBarkEndpoint("ftp://api.day.app/abcKey123")).toThrow(/http/);
    expect(buildMobileOpenDeepLink({ sessionId: "sess 1", tab: "approvals" })).toBe(
      "agy://open?tab=approvals&sessionId=sess+1",
    );

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ code: 200, message: "success" }), { status: 200 });
    }) as unknown as typeof fetch;

    const pushService = new RemotePushService({ fetchImpl: mockFetch });
    // Skips when onlyWhenOffline=true and clients are online
    const skippedRes = await pushService.sendNotification(
      {
        barkEnabled: true,
        barkUrl: "https://api.day.app/myKey1",
        onApproval: true,
        onComplete: true,
        onError: true,
        onlyWhenOffline: true,
      },
      {
        dedupKey: "k1",
        title: "需要审批",
        body: "测试内容",
        hasOnlineClients: true,
      },
    );
    expect(skippedRes).toEqual({ ok: true, skipped: true });
    expect(calls).toHaveLength(0);

    // Sends and deduplicates
    const okRes = await pushService.sendNotification(
      {
        barkEnabled: true,
        barkUrl: "https://api.day.app/myKey1",
        onApproval: true,
        onComplete: true,
        onError: true,
        onlyWhenOffline: true,
      },
      {
        dedupKey: "k2",
        title: "需要审批",
        body: "允许执行命令",
        sessionId: "sess-push-1",
        tab: "approvals",
        hasOnlineClients: false,
      },
    );
    expect(okRes.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.day.app/myKey1");
    expect(calls[0]?.body).toMatchObject({
      title: "需要审批",
      level: "timeSensitive",
      url: "agy://open?tab=approvals&sessionId=sess-push-1",
    });
    const dupRes = await pushService.sendNotification(
      {
        barkEnabled: true,
        barkUrl: "https://api.day.app/myKey1",
        onApproval: true,
        onComplete: true,
        onError: true,
        onlyWhenOffline: false,
      },
      { dedupKey: "k2", title: "需要审批", body: "重复" },
    );
    expect(dupRes).toEqual({ ok: true, skipped: true });
    expect(calls).toHaveLength(1);

    // LanWebUiServer integration: /api/push-settings + broadcastEvent offline push
    const onPushChanged = vi.fn();
    const server = new LanWebUiServer({
      listSessions: async () => [],
      getSessionTranscript: async () => ({
        session: makeSession(),
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      onPushConfigChanged: onPushChanged,
      pushFetchImpl: mockFetch,
    });
    server.setAllowRemoteFullAccess(true);
    const status = await server.start(0);
    try {
      const base = `http://127.0.0.1:${status.port}`;
      const pairRes = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: status.pairingCode, label: "iPhone Test" }),
      });
      expect(pairRes.status).toBe(200);
      const pairJson = (await pairRes.json()) as { token: string };
      const headers = {
        Authorization: `Bearer ${pairJson.token}`,
        "Content-Type": "application/json",
        "X-AGY-Remote": "1",
      };

      const putRes = await fetch(`${base}/api/push-settings`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          barkEnabled: true,
          barkUrl: "https://api.day.app/devKey999/这里改成你自己的推送内容",
          onlyWhenOffline: true,
        }),
      });
      expect(putRes.status).toBe(200);
      const putJson = (await putRes.json()) as { ok: boolean; push: { barkUrl: string } };
      expect(putJson.push.barkUrl).toBe("https://api.day.app/devKey999");
      expect(onPushChanged).toHaveBeenCalledTimes(1);

      const getRes = await fetch(`${base}/api/push-settings`, { headers });
      expect(getRes.status).toBe(200);

      const testRes = await fetch(`${base}/api/push-settings/test`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      });
      expect(testRes.status).toBe(200);

      // Broadcast permission_request with 0 SSE clients -> triggers Bark push
      server.broadcastEvent({
        type: "permission_request",
        sessionId: "sess-offline-1",
        request: {
          requestId: "perm-push-1",
          sessionId: "sess-offline-1",
          toolCallId: "tc-1",
          toolKind: "command",
          toolTitle: "运行构建脚本",
          toolKey: "run_command",
          reason: "需要授权运行",
          rawInput: {},
          options: [{ optionId: "o1", name: "Allow once", kind: "allow_once" }],
          createdAt: Date.now(),
        },
      });
      await new Promise((r) => setTimeout(r, 30));
      expect(calls.some((c) => c.body.title === "需要权限审批")).toBe(true);
    } finally {
      await server.stop();
    }
  });

  it("reads remote-attachments JPEG images via resolveLocalImageToDataUrl and /api/sessions/:id/images/read", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-remote-att-"));
    const remoteAttDir = path.join(tmpRoot, "remote-attachments");
    fs.mkdirSync(remoteAttDir, { recursive: true });
    const imgPath = path.join(remoteAttDir, "1796143234486-IMG_3991.jpg");
    const jpegBytes = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    fs.writeFileSync(imgPath, jpegBytes);

    try {
      const blocked = resolveLocalImageToDataUrl(imgPath, {
        allowedRoots: [path.join(tmpRoot, "pasted-images")],
      });
      expect(blocked.ok).toBe(false);

      const allowed = resolveLocalImageToDataUrl(imgPath, {
        allowedRoots: [remoteAttDir],
      });
      expect(allowed.ok).toBe(true);
      expect(allowed.dataUrl).toBe(`data:image/jpeg;base64,${jpegBytes.toString("base64")}`);

      const session = makeSession({ id: "sess-img-read" });
      const server = new LanWebUiServer({
        getHostName: () => "Test Host",
        getPairingCode: () => "654321",
        listSessions: async () => [session],
        getSessionTranscript: async () => ({
          session,
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        }),
        sendPrompt: async () => ({ turnId: "t1" }),
        cancelTurn: async () => {},
        respondPermission: async () => {},
        respondAsk: async () => {},
        readSessionImage: async (_sid, rawPath) => {
          const res = resolveLocalImageToDataUrl(rawPath, {
            allowedRoots: [remoteAttDir],
          });
          if (!res.ok || !res.dataUrl) {
            return { ok: false, error: res.error };
          }
          return {
            ok: true,
            dataUrl: res.dataUrl,
            mimeType: "image/jpeg",
            fileName: path.basename(res.resolvedPath || rawPath),
          };
        },
      });
      const status = await server.start(0);
      try {
        const base = `http://127.0.0.1:${status.port}`;
        const pairRes = await fetch(`${base}/api/pair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: status.pairingCode, label: "iPhone Image Test" }),
        });
        const pairJson = (await pairRes.json()) as { token: string };
        const imgRes = await fetch(
          `${base}/api/sessions/${encodeURIComponent(session.id)}/images/read?path=${encodeURIComponent(imgPath)}`,
          {
            headers: {
              Authorization: `Bearer ${pairJson.token}`,
              "X-AGY-Remote": "1",
            },
          },
        );
        expect(imgRes.status).toBe(200);
        const imgJson = (await imgRes.json()) as {
          ok: boolean;
          dataUrl: string;
          mimeType: string;
          fileName: string;
        };
        expect(imgJson.ok).toBe(true);
        expect(imgJson.mimeType).toBe("image/jpeg");
        expect(imgJson.fileName).toBe("1796143234486-IMG_3991.jpg");
        expect(imgJson.dataUrl).toBe(`data:image/jpeg;base64,${jpegBytes.toString("base64")}`);
      } finally {
        await server.stop();
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("supports /api/terminals sessionId worktree cwd resolution, raw stdin input, SSE seq, and sinceSeq incremental cursor with overflow/clear reset", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-remote-term-"));
    const projectRoot = path.join(tmpRoot, "repo-main");
    const worktreeRoot = path.join(tmpRoot, "repo-wt-feat");
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(worktreeRoot, { recursive: true });

    const dataEvents: Array<{ id: string; chunk: string; seq: number }> = [];
    let serverRef: LanWebUiServer | null = null;
    const termSvc = new InteractiveTerminalService({
      onData: (ev) => {
        dataEvents.push(ev);
        serverRef?.broadcastTerminalEvent({
          type: "terminal_data",
          id: ev.id,
          chunk: ev.chunk,
          seq: ev.seq,
        });
      },
      onExit: (ev) => {
        serverRef?.broadcastTerminalEvent({
          type: "terminal_exit",
          id: ev.id,
          exitCode: ev.exitCode,
        });
      },
    });

    try {
      const project = makeProject({ id: "proj-term-1", rootPath: projectRoot });
      const wtSession = makeSession({
        id: "sess-wt-1",
        projectId: project.id,
        worktreePath: worktreeRoot,
      });
      const mainSession = makeSession({
        id: "sess-main-1",
        projectId: project.id,
        worktreePath: null,
      });
      const sessionsById = new Map<string, Session>([
        [wtSession.id, wtSession],
        [mainSession.id, mainSession],
      ]);

      const server = new LanWebUiServer({
        allowRemoteFullAccess: true,
        listProjects: async () => [project],
        listSessions: async () => [wtSession, mainSession],
        getSessionTranscript: async (sid) => ({
          session: sessionsById.get(sid) ?? null,
          blocks: [],
          pendingPermissions: [],
          pendingAsks: [],
          pendingPlans: [],
          isRunning: false,
        }),
        sendPrompt: async () => ({ turnId: "t1" }),
        cancelTurn: async () => {},
        respondPermission: async () => {},
        respondAsk: async () => {},
        listTerminals: () => termSvc.list(),
        createTerminal: (input) => termSvc.create(input),
        getTerminalBuffer: (id, opts) => termSvc.getBuffer(id, opts),
        writeTerminal: (id, input, opts) =>
          opts?.raw ? termSvc.writeRaw(id, input) : termSvc.write(id, input),
        writeRawTerminal: (id, raw) => termSvc.writeRaw(id, raw),
        renameTerminal: (id, title) => termSvc.rename(id, title),
        interruptTerminal: (id) => termSvc.interrupt(id),
        clearTerminalBuffer: (id) => termSvc.clearBuffer(id),
        closeTerminal: (id) => termSvc.close(id),
      });
      serverRef = server;
      activeServers.push(server);

      const st = await server.start(0);
      const base = `http://127.0.0.1:${st.port}`;
      const pairRes = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: st.pairingCode, label: "iPhone Terminal" }),
      });
      const { token } = (await pairRes.json()) as { token: string };
      const headers = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-AGY-Remote": "1",
      };

      // 1. POST /api/terminals with sessionId resolves session.worktreePath automatically
      const createWtRes = await fetch(`${base}/api/terminals`, {
        method: "POST",
        headers,
        body: JSON.stringify({ sessionId: wtSession.id, title: "WT Shell" }),
      });
      expect(createWtRes.status).toBe(201);
      const createdWtJson = (await createWtRes.json()) as {
        ok: boolean;
        terminal: {
          id: string;
          cwd: string;
          title: string | null;
          projectId: string | null;
          sessionId: string | null;
          seq: number;
          detectedPorts: number[];
        };
      };
      expect(createdWtJson.terminal.cwd).toBe(path.resolve(worktreeRoot));
      expect(createdWtJson.terminal.title).toBe("WT Shell");
      expect(createdWtJson.terminal.sessionId).toBe(wtSession.id);
      expect(createdWtJson.terminal.projectId).toBe(project.id);
      expect(Array.isArray(createdWtJson.terminal.detectedPorts)).toBe(true);

      // Session without worktreePath falls back to project.rootPath
      const createMainRes = await fetch(`${base}/api/terminals`, {
        method: "POST",
        headers,
        body: JSON.stringify({ sessionId: mainSession.id }),
      });
      expect(createMainRes.status).toBe(201);
      const createdMainJson = (await createMainRes.json()) as {
        terminal: { id: string; cwd: string };
      };
      expect(createdMainJson.terminal.cwd).toBe(path.resolve(projectRoot));

      // Reject UNC cwd
      const badUncRes = await fetch(`${base}/api/terminals`, {
        method: "POST",
        headers,
        body: JSON.stringify({ cwd: "\\\\evil-host\\share" }),
      });
      expect(badUncRes.status).toBe(400);

      const termId = createdWtJson.terminal.id;

      // 2. Initial output snapshot without sinceSeq returns reset=true and cursor seq
      const initOutRes = await fetch(`${base}/api/terminals/${encodeURIComponent(termId)}/output`, {
        headers,
      });
      expect(initOutRes.status).toBe(200);
      const initOut = (await initOutRes.json()) as {
        id: string;
        output: string;
        delta: string;
        reset: boolean;
        seq: number;
        running: boolean;
        exitCode: number | null;
      };
      expect(initOut.reset).toBe(true);
      expect(initOut.seq).toBeGreaterThanOrEqual(1);
      expect(initOut.delta).toBe(initOut.output);
      expect(initOut.running).toBe(true);
      expect(initOut.exitCode).toBeNull();

      // Catch-up with current seq returns empty delta and reset=false (retry if shell startup banner arrived mid-flight)
      let caughtUp: { delta: string; reset: boolean; seq: number } = {
        delta: "",
        reset: false,
        seq: initOut.seq,
      };
      await vi.waitFor(
        async () => {
          const snapRes = await fetch(
            `${base}/api/terminals/${encodeURIComponent(termId)}/output`,
            { headers },
          );
          const snap = (await snapRes.json()) as { seq: number };
          const catchRes = await fetch(
            `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${snap.seq}`,
            { headers },
          );
          caughtUp = (await catchRes.json()) as {
            delta: string;
            reset: boolean;
            seq: number;
          };
          expect(caughtUp.reset).toBe(false);
          expect(caughtUp.delta).toBe("");
        },
        { timeout: 3_000 },
      );

      // 3. Line-mode write appends "$ <cmd>" echo and advances seq incrementally
      const writeLineRes = await fetch(
        `${base}/api/terminals/${encodeURIComponent(termId)}/write`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ data: "echo cursor-delta-marker" }),
        },
      );
      expect(writeLineRes.status).toBe(200);

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${caughtUp.seq}`,
            { headers },
          );
          const body = (await res.json()) as { delta: string; reset: boolean; seq: number };
          expect(body.reset).toBe(false);
          expect(body.delta).toContain("$ echo cursor-delta-marker");
          // Wait until both the "$ echo ..." line and actual shell stdout output have arrived
          expect(body.delta.split("cursor-delta-marker").length - 1).toBeGreaterThanOrEqual(2);
        },
        { timeout: 5_000 },
      );

      const afterLineOut = (await (
        await fetch(
          `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${caughtUp.seq}`,
          { headers },
        )
      ).json()) as { delta: string; reset: boolean; seq: number; output: string };
      expect(afterLineOut.reset).toBe(false);
      expect(afterLineOut.seq).toBeGreaterThan(caughtUp.seq);
      expect(
        dataEvents.some((e) => e.id === termId && typeof e.seq === "number" && e.seq > 1),
      ).toBe(true);

      // 4. Raw stdin write (`raw: true`) writes directly to child.stdin without "$ " echo, plus title rename
      const beforeRawSeq = afterLineOut.seq;
      const writeRawRes = await fetch(`${base}/api/terminals/${encodeURIComponent(termId)}/write`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          data: "echo raw-direct-marker\n",
          raw: true,
          title: "Renamed WT Shell",
        }),
      });
      expect(writeRawRes.status).toBe(200);

      await vi.waitFor(
        async () => {
          const res = await fetch(
            `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${beforeRawSeq}`,
            { headers },
          );
          const body = (await res.json()) as { delta: string; reset: boolean };
          expect(body.reset).toBe(false);
          expect(body.delta).toContain("raw-direct-marker");
          expect(body.delta).not.toContain("$ echo raw-direct-marker");
        },
        { timeout: 5_000 },
      );

      const listRes = await fetch(`${base}/api/terminals`, { headers });
      const listJson = (await listRes.json()) as {
        terminals: Array<{ id: string; title: string | null }>;
      };
      expect(listJson.terminals.find((t) => t.id === termId)?.title).toBe("Renamed WT Shell");

      // 5. Clearing buffer advances baseSeq so stale sinceSeq triggers reset=true
      // Pause OS pipe reads on the real shell process so delayed Windows PowerShell prompt
      // output (`PS <cwd>> `) from step 4 cannot race with deterministic clear/ring-buffer assertions.
      const internalMap = (
        termSvc as unknown as {
          terminals: Map<
            string,
            {
              child: {
                stdout: EventEmitter & { pause: () => void };
                stderr: EventEmitter & { pause: () => void };
              };
            }
          >;
        }
      ).terminals;
      const managedEntry = internalMap.get(termId)!;
      managedEntry.child.stdout.pause();
      managedEntry.child.stderr.pause();

      const preClearSnap = (await (
        await fetch(`${base}/api/terminals/${encodeURIComponent(termId)}/output`, { headers })
      ).json()) as { seq: number };
      const clearRes = await fetch(`${base}/api/terminals/${encodeURIComponent(termId)}/write`, {
        method: "POST",
        headers,
        body: JSON.stringify({ clear: true }),
      });
      expect(clearRes.status).toBe(200);

      const afterClear = (await (
        await fetch(
          `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${preClearSnap.seq}`,
          { headers },
        )
      ).json()) as { output: string; delta: string; reset: boolean; seq: number };
      expect(afterClear.reset).toBe(true);
      expect(afterClear.output).toBe("");
      expect(afterClear.delta).toBe("");

      // Catching up with post-clear seq returns reset=false
      const postClearCatchup = (await (
        await fetch(
          `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${afterClear.seq}`,
          { headers },
        )
      ).json()) as { reset: boolean; delta: string };
      expect(postClearCatchup.reset).toBe(false);
      expect(postClearCatchup.delta).toBe("");

      // 6. Buffer ring overflow (> 120,000 chars) evicts old chunks and triggers reset=true for evicted cursor
      managedEntry.child.stdout.emit("data", Buffer.from("FIRST_CHUNK\n", "utf8"));
      const beforeOverflow = (await (
        await fetch(
          `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${afterClear.seq}`,
          { headers },
        )
      ).json()) as { seq: number; delta: string; reset: boolean };
      expect(beforeOverflow.reset).toBe(false);
      expect(beforeOverflow.delta).toBe("FIRST_CHUNK\n");

      // Emit 2 chunks of 70,000 chars (140,000 > MAX_BUFFER_CHARS=120,000) to evict FIRST_CHUNK
      managedEntry.child.stdout.emit("data", Buffer.alloc(70_000, "X"));
      managedEntry.child.stdout.emit("data", Buffer.alloc(70_000, "Y"));

      const staleOverflowOut = (await (
        await fetch(
          `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${afterClear.seq}`,
          { headers },
        )
      ).json()) as { output: string; delta: string; reset: boolean; seq: number };
      expect(staleOverflowOut.reset).toBe(true);
      expect(staleOverflowOut.output.length).toBe(120_000);
      expect(staleOverflowOut.delta.length).toBe(120_000);

      const caughtUpAfterOverflow = (await (
        await fetch(
          `${base}/api/terminals/${encodeURIComponent(termId)}/output?sinceSeq=${staleOverflowOut.seq}`,
          { headers },
        )
      ).json()) as { reset: boolean; delta: string };
      expect(caughtUpAfterOverflow.reset).toBe(false);
      expect(caughtUpAfterOverflow.delta).toBe("");
    } finally {
      termSvc.disposeAll();
      await new Promise((r) => setTimeout(r, 80));
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it("preserves cross-backend plannerBackendId on partial /api/models/orchestrator updates and exposes masked backends in GET /api/models", async () => {
    const session = makeSession();
    const receivedUpdates: Array<Record<string, unknown>> = [];
    const srv = new LanWebUiServer({
      listSessions: async () => [session],
      getSessionTranscript: async () => ({
        session,
        blocks: [],
        turns: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      listModels: async () => ({
        models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", thoughtLevels: [] }],
        defaultModelId: "gemini-4-hydrogen",
        defaultThoughtLevel: "medium",
        orchestratorSettings: {
          plannerBackendId: "claude-code",
          plannerModelId: null,
          plannerThoughtLevel: null,
          executorBackendId: "codex",
          executorModelId: null,
          executorThoughtLevel: null,
        },
        sessionOrchestratorOverrides: {
          [session.id]: {
            plannerBackendId: "claude-code",
            plannerModelId: null,
            plannerThoughtLevel: null,
          },
        },
        cliModelLabels: [],
        backends: [
          { id: "antigravity", kind: "antigravity", label: "Antigravity", enabled: true },
          { id: "claude-code", kind: "claude-code", label: "Claude Code", enabled: true },
        ],
      }),
      updateOrchestratorSettings: async (input) => {
        receivedUpdates.push(input as Record<string, unknown>);
        return {
          orchestratorSettings: {
            plannerBackendId: input.orchestratorSettings?.plannerBackendId ?? "claude-code",
            plannerModelId: input.orchestratorSettings?.plannerModelId ?? null,
            plannerThoughtLevel: input.orchestratorSettings?.plannerThoughtLevel ?? null,
            executorBackendId: input.orchestratorSettings?.executorBackendId ?? "codex",
            executorModelId: input.orchestratorSettings?.executorModelId ?? null,
            executorThoughtLevel: input.orchestratorSettings?.executorThoughtLevel ?? null,
          },
          sessionOrchestratorOverrides: {},
        };
      },
    });
    srv.setAllowRemoteFullAccess(true);
    const st = await srv.start(0);
    try {
      const base = `http://127.0.0.1:${st.port}`;
      const pairRes = await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: st.pairingCode, label: "Test Phone" }),
      });
      const { token } = (await pairRes.json()) as { token: string };
      const headers = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      };

      const modelsRes = await fetch(`${base}/api/models`, { headers });
      expect(modelsRes.status).toBe(200);
      const modelsJson = (await modelsRes.json()) as {
        backends?: Array<{ id: string; kind: string; label: string; enabled: boolean }>;
      };
      expect(modelsJson.backends).toEqual([
        { id: "antigravity", kind: "antigravity", label: "Antigravity", enabled: true },
        { id: "claude-code", kind: "claude-code", label: "Claude Code", enabled: true },
      ]);

      const patchPartial = await fetch(`${base}/api/models/orchestrator`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          orchestratorSettings: {
            plannerBackendId: "claude-code",
            executorBackendId: "codex",
          },
          sessionId: session.id,
          sessionOverride: {
            plannerModelId: "claude-sonnet-4",
            plannerThoughtLevel: "high",
          },
        }),
      });
      expect(patchPartial.status).toBe(200);
      expect(receivedUpdates).toHaveLength(1);
      const firstOv = receivedUpdates[0]?.sessionOverride as Record<string, unknown>;
      expect(Object.hasOwn(firstOv, "plannerBackendId")).toBe(false);
      expect(firstOv.plannerModelId).toBe("claude-sonnet-4");
    } finally {
      await srv.stop();
    }
  });

  it("blocks /api/computer/grant, snapshot rollback, and git commit with 403 when allowRemoteFullAccess is disabled", async () => {
    const sess = makeSession({ id: "sess-gate-1", title: "Gate Test" });
    const grantSpy = vi.fn(async () => ({
      enabled: true,
      sessionId: sess.id,
      leaseRemainingSteps: 10,
      leaseExpiresAt: Date.now() + 60_000,
    }));
    const rollbackSpy = vi.fn(async () => ({ ok: true, rolledBackPaths: ["src/a.ts"] }));
    const commitSpy = vi.fn(async () => ({ ok: true, commitHash: "deadbeef" }));
    const pushChangedSpy = vi.fn();
    const orchestratorSpy = vi.fn(async () => ({
      orchestratorSettings: {
        plannerBackendId: "claude-code",
        plannerModelId: null,
        plannerThoughtLevel: null,
        executorBackendId: "codex",
        executorModelId: null,
        executorThoughtLevel: null,
      },
      sessionOrchestratorOverrides: {},
    }));
    const audits: Array<{ action: string; detail?: Record<string, unknown> }> = [];

    const srv = new LanWebUiServer({
      listSessions: async () => [sess],
      getSessionTranscript: async () => ({
        session: sess,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        pendingPlans: [],
        isRunning: false,
      }),
      sendPrompt: async () => ({ turnId: "t1" }),
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      grantComputerLease: grantSpy,
      listSessionSnapshots: async () => [
        {
          id: "snap-1",
          sessionId: sess.id,
          turnId: "turn-1",
          relPath: "src/a.ts",
          op: "modified",
          preHash: "h1",
          postHash: "h2",
          preBlobOid: "b1",
          diffHunks: [],
          rolledBack: false,
          createdAt: Date.now(),
        },
      ],
      rollbackSessionTurn: rollbackSpy,
      commitSessionChanges: commitSpy,
      onPushConfigChanged: pushChangedSpy,
      updateOrchestratorSettings: orchestratorSpy,
      onAudit: (action, _summary, detail) => {
        audits.push({ action, detail });
      },
    });
    activeServers.push(srv);
    const st = await srv.start(0);
    const base = `http://127.0.0.1:${st.port}`;

    const pairJson = (await (
      await fetch(`${base}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: st.pairingCode, label: "iPhone Gate" }),
      })
    ).json()) as { token: string };
    const headers = {
      Authorization: `Bearer ${pairJson.token}`,
      "Content-Type": "application/json",
    };

    // Default allowRemoteFullAccess=false must reject all 3 high-risk write/control routes with 403
    const grantBlocked = await fetch(`${base}/api/computer/grant`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: sess.id, maxSteps: 10, ttlSeconds: 60 }),
    });
    expect(grantBlocked.status).toBe(403);
    expect(grantSpy).not.toHaveBeenCalled();

    const rollbackBlocked = await fetch(
      `${base}/api/sessions/${sess.id}/snapshots/turn-1/rollback`,
      { method: "POST", headers },
    );
    expect(rollbackBlocked.status).toBe(403);
    expect(rollbackSpy).not.toHaveBeenCalled();

    const commitBlocked = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "feat: blocked commit" }),
    });
    expect(commitBlocked.status).toBe(403);
    expect(commitSpy).not.toHaveBeenCalled();

    const pushBlocked = await fetch(`${base}/api/push-settings`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ barkEnabled: true, barkUrl: "https://api.day.app/blockedKey" }),
    });
    expect(pushBlocked.status).toBe(403);
    expect(pushChangedSpy).not.toHaveBeenCalled();

    const orchestratorBlocked = await fetch(`${base}/api/models/orchestrator`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ orchestratorSettings: { plannerBackendId: "claude-code" } }),
    });
    expect(orchestratorBlocked.status).toBe(403);
    expect(orchestratorSpy).not.toHaveBeenCalled();

    const blockedActions = audits
      .filter((a) => a.action === "lan.permission_escalation_blocked")
      .map((a) => String(a.detail?.action ?? ""));
    expect(blockedActions).toEqual([
      "POST /api/computer/grant",
      `POST /api/sessions/${sess.id}/snapshots/turn-1/rollback`,
      `POST /api/sessions/${sess.id}/git/commit`,
      "PUT /api/push-settings",
      "PATCH /api/models/orchestrator",
    ]);

    // Enabling allowRemoteFullAccess permits all 5 routes
    srv.setAllowRemoteFullAccess(true);

    const grantOk = await fetch(`${base}/api/computer/grant`, {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: sess.id, maxSteps: 10, ttlSeconds: 60 }),
    });
    expect(grantOk.status).toBe(200);
    expect(grantSpy).toHaveBeenCalledTimes(1);

    const rollbackOk = await fetch(`${base}/api/sessions/${sess.id}/snapshots/turn-1/rollback`, {
      method: "POST",
      headers,
    });
    expect(rollbackOk.status).toBe(200);
    expect(rollbackSpy).toHaveBeenCalledTimes(1);

    const commitOk = await fetch(`${base}/api/sessions/${sess.id}/git/commit`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "feat: allowed commit" }),
    });
    expect(commitOk.status).toBe(200);
    expect(commitSpy).toHaveBeenCalledTimes(1);

    const pushOk = await fetch(`${base}/api/push-settings`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ barkEnabled: true, barkUrl: "https://api.day.app/allowedKey" }),
    });
    expect(pushOk.status).toBe(200);
    expect(pushChangedSpy).toHaveBeenCalledTimes(1);

    const orchestratorOk = await fetch(`${base}/api/models/orchestrator`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ orchestratorSettings: { plannerBackendId: "claude-code" } }),
    });
    expect(orchestratorOk.status).toBe(200);
    expect(orchestratorSpy).toHaveBeenCalledTimes(1);
  });
});
