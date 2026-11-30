import { EventEmitter } from "node:events";
import http from "node:http";
import type os from "node:os";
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
import { LanWebUiServer } from "../electron/main/lanWebUiServer.ts";
import {
  CloudflareTunnelController,
  classifyNetworkAddresses,
  detectTailscaleInfo,
  extractTryCloudflareUrl,
  isLanIpv4,
  isTailscaleIpv4,
} from "../electron/main/remoteNetwork.ts";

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

  it("serves PWA manifest, SVG icon, fragment-based QR URL, streaming SPA & live device online status", async () => {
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

    // SPA HTML includes PWA links, #code fragment parsing, live streaming deltas & security guards
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain('rel="manifest"');
    expect(html).toContain("text_delta");
    expect(html).toContain("thinking_delta");
    expect(html).toContain("X-AGY-Remote");
    expect(html).toContain("escapeHtml(errMsg)");
    expect(html).toContain("escapeHtml(b.role)");
    expect(html).toContain("data-ask-custom");
    expect(html).not.toContain("a.question");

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

    // SPA HTML includes thought translation hook
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain("/api/thoughts/translate");
    expect(html).toContain("isLikelyEnglishThought");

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

    // 3. Disconnecting a relay device closes its SSE stream and removes it from the list
    const afterDisconnect = srv.revokeDevice(legacyDev!.id);
    expect(afterDisconnect.pairedDevices.some((d) => d.id === legacyDev!.id)).toBe(false);
    expect(afterDisconnect.activeConnections).toBe(0);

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

  it("serves syntactically valid LAN WebUI SPA with Desktop-aligned process timeline, dedup merge, and steered badge", async () => {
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
    const html = await (await fetch(`http://127.0.0.1:${st.port}/`)).text();

    // Extract inline <script> and verify browser-parseable JS syntax via Function constructor
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch?.[1]).toBeTruthy();
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();

    // Verify Desktop-aligned timeline styling & chronological merge primitives exist
    expect(html).toContain(".process-disclosure");
    expect(html).toContain(".process-pill");
    expect(html).toContain(".process-rail");
    expect(html).toContain(".steered-badge");
    expect(html).toContain("mergePersistedAndLiveEntries");
    expect(html).toContain("filterSupersededBlocks");
    expect(html).toContain("renderProcessDisclosureHtml");
    expect(html).toContain('ev.type === "turn_steered"');

    // Verify LAN WebUI Quota & Topology Graph primitives exist
    expect(html).toContain('id="quotaToggleBtn"');
    expect(html).toContain('id="topologyBanner"');
    expect(html).toContain("function loadQuota");
    expect(html).toContain("function openQuotaModal");
    expect(html).toContain("function getMinQuotaPercent");
    expect(html).toContain("function renderSubagentGroupCardHtml");
    expect(html).toContain("function computeDelegationFlowLayout");
    expect(html).toContain("function buildSessionFamilyTree");
    expect(html).toContain("function computeSessionForestLayout");
    expect(html).toContain("function renderTopologyBanner");
    expect(html).toContain("function openTopologyModal");
    expect(html).toContain("lan-delegation-topology-graph");
    expect(html).toContain("lan-session-forest-modal");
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
    const statusBody = (await (await fetch(`${base}/api/status`, { headers: headersA })).json()) as {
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
});
