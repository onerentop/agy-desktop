import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Session } from "@agy-desktop/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type HostDesktopCapturerSource,
  type HostNativeImage,
  registerHostPlatformRuntime,
  resetHostPlatformRuntime,
} from "../../server/src/hostPlatform.ts";
import {
  normalizeCjkAutolinks,
  sanitizeExternalHref,
  stripProtocolMarkers,
} from "../../web/src/lib/protocolMarkers.ts";

vi.mock("electron", () => ({
  app: { dock: { setBadge: vi.fn() } },
  nativeImage: { createFromBuffer: vi.fn(() => ({})) },
}));

const desktopCapturerGetSourcesMock = vi.fn(
  async (): Promise<HostDesktopCapturerSource[]> => [
    {
      id: "screen:0:0",
      name: "Entire Screen",
      thumbnail: { toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" } as HostNativeImage,
    },
  ],
);

import { ComputerUseService } from "../../server/src/computerUseService.ts";
import { RustHostClient } from "../../server/src/hostClient.ts";
import { LanWebUiServer } from "../../server/src/lanWebUiServer.ts";
import {
  computeMaxModelDownloadBytes,
  LOCAL_VOICE_MODEL_CATALOG,
  LocalVoiceEngine,
  parsePcm16WavToFloat32,
  validateVoiceModelDownloadUrl,
} from "../../server/src/localVoiceEngine.ts";
import { encodeQrMatrix, generateQrSvg } from "../../server/src/qrCodeSvg.ts";
import {
  buildSshArgs,
  escapeRemoteShellPath,
  parseProbeOutput,
  RemoteSshService,
} from "../../server/src/remoteSshService.ts";
import { SecretStore } from "../../server/src/secrets.ts";
import { isValidWavBuffer, validateSttEndpoint } from "../../server/src/voiceService.ts";
import { downsamplePcm, encodePcm16Wav, normalizeAndPadPcm } from "../../web/src/lib/audioWav.ts";
import {
  createInitialLiveVoiceState,
  insertTextAtCursor,
  stripMarkdownForSpeech,
  transitionLiveVoice,
} from "../../web/src/lib/voiceState.ts";
import { createUnreadBadgePng } from "../electron/main/taskbarBadge.ts";

describe("Batch 9: LAN WebUI, Voice, SSH Remote Hosts, Computer Use & Taskbar Badge", () => {
  let activeServer: LanWebUiServer | null = null;
  const tempDirs: string[] = [];

  beforeEach(() => {
    desktopCapturerGetSourcesMock.mockReset();
    desktopCapturerGetSourcesMock.mockResolvedValue([
      {
        id: "screen:0:0",
        name: "Entire Screen",
        thumbnail: { toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" } as HostNativeImage,
      },
    ]);
    registerHostPlatformRuntime({
      desktopCapturer: {
        getSources: desktopCapturerGetSourcesMock,
      },
      shell: {
        openExternal: vi.fn(async () => {}),
        openPath: vi.fn(async () => ""),
        showItemInFolder: vi.fn(),
      },
    });
  });

  afterEach(async () => {
    resetHostPlatformRuntime();
    if (activeServer) {
      await activeServer.stop();
      activeServer = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("B9-LAN-1: generates local scannable SVG QR code without external dependencies", () => {
    const payload = "http://192.168.1.42:39393/?code=847291";
    const matrix = encodeQrMatrix(payload);
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix.every((row) => row.length === matrix.length)).toBe(true);

    const svg = generateQrSvg(payload);
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain("<rect ");
    expect(svg).not.toContain("<image");
    expect(svg).not.toContain("qrserver");
    expect(svg).not.toContain("googleapis");
  });

  it("B9-LAN-1: enforces 401 auth, 6-digit pairing, revocation, safe SPA HTML & refreshPairingCode audit", async () => {
    const fakeSession: Session = {
      id: "sess-lan-1",
      projectId: null,
      title: "LAN Remote Test Session",
      acpSessionId: null,
      mode: "agent",
      permissionMode: "ask",
      modelId: null,
      thoughtLevel: null,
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
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const sentPrompts: Array<{ sessionId: string; text: string }> = [];
    const auditCalls: Array<{ action: string; summary: string }> = [];
    activeServer = new LanWebUiServer({
      listSessions: async () => [fakeSession],
      getSessionTranscript: async () => ({
        session: fakeSession,
        blocks: [],
        pendingPermissions: [],
        pendingAsks: [],
        isRunning: false,
      }),
      sendPrompt: async (sessionId, text) => {
        sentPrompts.push({ sessionId, text });
        return { turnId: "turn-1" };
      },
      cancelTurn: async () => {},
      respondPermission: async () => {},
      respondAsk: async () => {},
      onAudit: (action, summary) => {
        auditCalls.push({ action, summary });
      },
      preferMobileWebDist: false,
    });

    const started = await activeServer.start(0);
    expect(started.running).toBe(true);
    expect(started.port).toBeGreaterThan(0);
    expect(started.pairingCode).toMatch(/^\d{6}$/);
    expect(started.qrSvg).toContain("<svg ");

    const base = `http://127.0.0.1:${started.port}`;

    // Verify fallback HTML (when mobile-web dist hosting is disabled) serves the hardened control-plane landing page without legacy inline JS
    const spaRes = await fetch(`${base}/`);
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("x-frame-options")).toBe("DENY");
    expect(spaRes.headers.get("x-content-type-options")).toBe("nosniff");
    const spaHtml = await spaRes.text();
    expect(spaHtml).toContain("AGY Desktop Control Plane");
    expect(spaHtml).toContain("POST /api/rpc");
    expect(spaHtml).toContain("/desktop/");
    expect(spaHtml).not.toContain("<script");

    // Verify refreshPairingCode logs correct action/summary order
    const refreshed = activeServer.refreshPairingCode();
    expect(refreshed.pairingCode).toMatch(/^\d{6}$/);
    expect(auditCalls.some((e) => e.action === "lan.refresh_code")).toBe(true);
    expect(auditCalls.some((e) => e.action === "lan")).toBe(false);

    // 1. Unauthenticated /api/sessions must return 401
    const unauthRes = await fetch(`${base}/api/sessions`);
    expect(unauthRes.status).toBe(401);

    // 2. Wrong pairing code must return 401
    const badPair = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "000000" === refreshed.pairingCode ? "999999" : "000000" }),
    });
    expect(badPair.status).toBe(401);

    // 3. Correct 6-digit code swaps for Bearer token and rotates code (one-time)
    const goodPair = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: refreshed.pairingCode, label: "iPhone Safari" }),
    });
    expect(goodPair.status).toBe(200);
    const pairData = (await goodPair.json()) as {
      token: string;
      device: { id: string; label: string };
    };
    expect(pairData.token.length).toBeGreaterThanOrEqual(64);
    expect(pairData.device.label).toBe("iPhone Safari");

    // Reusing old pairing code immediately fails
    const replayPair = await fetch(`${base}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: refreshed.pairingCode }),
    });
    expect(replayPair.status).toBe(401);

    // 4. Authenticated /api/sessions & prompt dispatch succeed
    const sessionsRes = await fetch(`${base}/api/sessions`, {
      headers: { Authorization: `Bearer ${pairData.token}` },
    });
    expect(sessionsRes.status).toBe(200);
    const sessionsJson = (await sessionsRes.json()) as Session[];
    expect(sessionsJson).toHaveLength(1);
    expect(sessionsJson[0]?.id).toBe("sess-lan-1");

    const promptRes = await fetch(`${base}/api/sessions/sess-lan-1/prompt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pairData.token}`,
      },
      body: JSON.stringify({ text: "Hello from mobile" }),
    });
    expect(promptRes.status).toBe(200);
    expect(sentPrompts).toEqual([{ sessionId: "sess-lan-1", text: "Hello from mobile" }]);

    // 5. Revoking device immediately rejects Bearer token with 401
    activeServer.revokeDevice(pairData.device.id);
    const revokedRes = await fetch(`${base}/api/sessions`, {
      headers: { Authorization: `Bearer ${pairData.token}` },
    });
    expect(revokedRes.status).toBe(401);
  });

  it("B9-VOICE-1 & B9-VOICE-2: validates STT endpoints, cursor insertion, Live Voice transitions & Markdown stripping", () => {
    expect(validateSttEndpoint("https://api.openai.com/v1/audio/transcriptions", false).ok).toBe(
      true,
    );
    expect(validateSttEndpoint("http://127.0.0.1:8080/transcribe", false).ok).toBe(true);
    expect(validateSttEndpoint("http://192.168.1.99:8080/transcribe", false).ok).toBe(false);
    expect(validateSttEndpoint("http://192.168.1.99:8080/transcribe", true).ok).toBe(true);
    expect(validateSttEndpoint("ftp://example.com/stt", true).ok).toBe(false);

    // Verify PCM resampling, normalization/padding & WAV header validation used by Windows offline STT
    const raw48k = new Float32Array(480);
    for (let i = 0; i < raw48k.length; i++) {
      raw48k[i] = Math.sin((2 * Math.PI * i) / 48) * 0.1;
    }
    const resampled16k = downsamplePcm(raw48k, 48000, 16000);
    expect(resampled16k.length).toBe(160);

    const normalized = normalizeAndPadPcm(resampled16k, 16000, 0.1);
    expect(normalized.peak).toBeGreaterThan(0.08);
    expect(normalized.samples.length).toBe(resampled16k.length + 1600 * 2);
    expect(Math.max(...normalized.samples)).toBeCloseTo(0.9, 1);

    const wavBytes = encodePcm16Wav(normalized.samples, 16000);
    expect(wavBytes.length).toBe(44 + normalized.samples.length * 2);
    const wavBuf = Buffer.from(wavBytes);
    expect(isValidWavBuffer(wavBuf)).toBe(true);
    expect(isValidWavBuffer(Buffer.from("not-a-wav"))).toBe(false);

    // Verify local Whisper/SenseVoice PCM WAV parser roundtrip & model catalog
    const decodedPcm = parsePcm16WavToFloat32(wavBuf);
    expect(decodedPcm.length).toBe(normalized.samples.length);
    expect(Math.max(...decodedPcm)).toBeCloseTo(0.9, 1);
    expect(LOCAL_VOICE_MODEL_CATALOG.some((m) => m.id === "whisper-small")).toBe(true);
    expect(LOCAL_VOICE_MODEL_CATALOG.some((m) => m.id === "qwen3-asr-0.6b")).toBe(true);
    expect(LOCAL_VOICE_MODEL_CATALOG.some((m) => m.id === "whisper-large-v3-turbo")).toBe(true);

    const emptyCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-voice-cat-"));
    tempDirs.push(emptyCacheDir);
    const localEngine = new LocalVoiceEngine({ cacheDir: emptyCacheDir });
    expect(localEngine.listModels()).toHaveLength(LOCAL_VOICE_MODEL_CATALOG.length);
    localEngine.dispose();

    const inserted = insertTextAtCursor("hello world", "beautiful", 6, 6);
    expect(inserted.nextText).toBe("hello beautiful world");

    const replaced = insertTextAtCursor("fix old bug", "new", 4, 7);
    expect(replaced.nextText).toBe("fix new bug");

    let s = createInitialLiveVoiceState();
    s = transitionLiveVoice(s, { type: "start" });
    expect(s.phase).toBe("listening");
    s = transitionLiveVoice(s, { type: "speech_final", text: "Summarize README" });
    expect(s.phase).toBe("thinking");
    s = transitionLiveVoice(s, { type: "assistant_reply", text: "Here is the summary." });
    expect(s.phase).toBe("speaking");
    // Barge-in interrupts speaking immediately
    s = transitionLiveVoice(s, { type: "barge_in" });
    expect(s.phase).toBe("listening");
    // Mute & unmute restores phase
    s = transitionLiveVoice(s, { type: "toggle_mute" });
    expect(s.phase).toBe("muted");
    s = transitionLiveVoice(s, { type: "toggle_mute" });
    expect(s.phase).toBe("listening");
    s = transitionLiveVoice(s, { type: "hangup" });
    expect(s.phase).toBe("ended");

    const plain = stripMarkdownForSpeech(
      "## Summary\nUse `pnpm test` and check [docs](https://example.com).\n```ts\nconst x = 1;\n```",
    );
    expect(plain).toContain("Summary");
    expect(plain).toContain("pnpm test");
    expect(plain).toContain("docs");
    expect(plain).not.toContain("```");
    expect(plain).not.toContain("##");
  });

  it("B9-SSH-1: builds anti-injection SSH args, safely escapes paths, and parses probe output", () => {
    const args = buildSshArgs(
      {
        host: "10.0.0.15",
        port: 2222,
        username: "dev",
        authKind: "key",
        identityFile: "~/.ssh/id_ed25519",
      },
      "uname -srm",
    );
    expect(args).toContain("BatchMode=yes");
    expect(args).toContain("ConnectTimeout=8");
    expect(args).toContain("StrictHostKeyChecking=accept-new");
    expect(args).toContain("-i");
    expect(args).toContain("--");
    expect(args[args.length - 2]).toBe("dev@10.0.0.15");

    // Reject option/flag injection and control characters
    expect(() =>
      buildSshArgs(
        {
          host: "-oProxyCommand=evil",
          port: 22,
          username: "dev",
          authKind: "agent",
          identityFile: null,
        },
        "uname",
      ),
    ).toThrow();
    expect(() =>
      buildSshArgs(
        {
          host: "example.com",
          port: 22,
          username: "-root",
          authKind: "agent",
          identityFile: null,
        },
        "uname",
      ),
    ).toThrow();
    expect(() =>
      buildSshArgs(
        {
          host: "example.com\nwhoami",
          port: 22,
          username: "dev",
          authKind: "agent",
          identityFile: null,
        },
        "uname",
      ),
    ).toThrow();

    expect(escapeRemoteShellPath("/home/dev/my'repo")).toBe("'/home/dev/my'\\''repo'");
    expect(() => escapeRemoteShellPath("/tmp/bad\npath")).toThrow();

    const parsed = parseProbeOutput("AGY_OS=Linux 6.8.0 x86_64\nAGY_VER=1.4.2\n");
    expect(parsed).toEqual({ osInfo: "Linux 6.8.0 x86_64", agyVersion: "1.4.2" });
    const noAgy = parseProbeOutput("AGY_OS=Darwin 24.0 arm64\nAGY_VER=not-found\n");
    expect(noAgy).toEqual({ osInfo: "Darwin 24.0 arm64", agyVersion: null });
  });

  it("B9-COMP-1 & B9-SSH-1 real Rust RPC roundtrip: ComputerUseService guards & emergencyStop + RemoteSshService probe hydration", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-batch9-rpc-"));
    tempDirs.push(dir);
    const dbPath = path.join(dir, "batch9.sqlite");
    const client = new RustHostClient({ dbPath });
    client.start();

    try {
      // 1. ComputerUseService real Rust RPC contract verification
      const computer = new ComputerUseService({
        host: client,
        focusWindow: async ({ targetProcess, windowTitle }) => ({
          ok: true,
          message: `Focused ${targetProcess ?? windowTitle ?? "window"}`,
        }),
      });
      const enabledState = await computer.updateSettings({
        enabled: true,
        defaultMaxSteps: 5,
        defaultTtlSeconds: 180,
      });
      expect(enabledState.enabled).toBe(true);
      expect(enabledState.hardBlockedProcesses).toContain("1password.exe");

      const grant = await computer.requestGrant({ sessionId: null });
      expect(grant.maxSteps).toBe(5);
      expect(grant.stepsUsed).toBe(0);

      // SelfTarget guard via windowTitle must block AGY Desktop
      const selfBlocked = await computer.executeAction({
        kind: "focus_hint",
        targetProcess: "electron.exe",
        windowTitle: "AGY Desktop",
      });
      expect(selfBlocked.ok).toBe(false);
      expect(selfBlocked.check.code).toBe("SELF_TARGET_BLOCKED");

      // Hard process blacklist must block 1password.exe
      const hardBlocked = await computer.executeAction({
        kind: "focus_hint",
        targetProcess: "1password.exe",
        windowTitle: "Vault",
      });
      expect(hardBlocked.ok).toBe(false);
      expect(hardBlocked.check.code).toBe("HARD_BLACKLIST_BLOCKED");

      // Benign target consumes 1 step and succeeds
      const allowed = await computer.executeAction({
        kind: "focus_hint",
        targetProcess: "notepad.exe",
        windowTitle: "Scratchpad",
      });
      expect(allowed.ok).toBe(true);
      expect(allowed.check.remainingSteps).toBe(4);

      // Emergency Stop returns full ComputerUsePolicyState with activeGrant === null & single audit entry
      const stoppedState = await computer.emergencyStop();
      expect(stoppedState.enabled).toBe(true);
      expect(stoppedState.activeGrant).toBeNull();
      expect(Array.isArray(stoppedState.hardBlockedProcesses)).toBe(true);
      expect(Array.isArray(stoppedState.customBlockedProcesses)).toBe(true);

      const audits = await client.call("audit.list", {
        category: "computer_use",
        limit: 50,
      });
      const stopEntries = audits.filter((a) => a.action === "computer.emergency_stop");
      expect(stopEntries).toHaveLength(1);

      // 2. RemoteSshService real Rust RPC roundtrip & probe hydration
      const secrets = new SecretStore(dir);
      const sshService = new RemoteSshService({ host: client, secrets });
      const created = await sshService.createHost({
        name: "Prod GPU Box",
        host: "10.20.30.40",
        port: 2222,
        username: "ubuntu",
        authKind: "key",
      });
      expect(created.lastProbeStatus).toBeNull();

      await client.call("remoteHost.updateProbe", {
        id: created.id,
        ok: true,
        osInfo: "Linux 6.8.0-45 x86_64",
        agyVersion: "1.6.0",
      });
      const afterOk = await sshService.listHosts();
      expect(afterOk).toHaveLength(1);
      expect(afterOk[0]?.lastProbeStatus).toBe("ok");
      expect(afterOk[0]?.lastProbeMessage).toContain("Linux 6.8.0-45 x86_64");
      expect(afterOk[0]?.lastProbeMessage).toContain("agy 1.6.0");
      expect(afterOk[0]?.lastProbedAt).toBeGreaterThan(0);

      await client.call("remoteHost.updateProbe", {
        id: created.id,
        ok: false,
        osInfo: "Connection timed out",
        agyVersion: null,
      });
      const afterFail = await sshService.listHosts();
      expect(afterFail[0]?.lastProbeStatus).toBe("error");
      expect(afterFail[0]?.lastProbeMessage).toContain("Connection timed out");
    } finally {
      await client.stop();
    }
  });

  it("B9-UX-1: generates valid PNG taskbar unread badge buffers for single and overflow counts", () => {
    const png1 = createUnreadBadgePng(1);
    const png9 = createUnreadBadgePng(9);
    const png15 = createUnreadBadgePng(15);

    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const buf of [png1, png9, png15]) {
      expect(buf.length).toBeGreaterThan(64);
      expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
    }
    expect(png1.equals(png9)).toBe(false);
    expect(png9.equals(png15)).toBe(false);
  });

  it("strips internal Goal protocol HTML comment markers outside code blocks while preserving code examples", () => {
    expect(stripProtocolMarkers("你好！有什么我可以帮你的吗？\n<!-- GOAL_COMPLETE -->")).toBe(
      "你好！有什么我可以帮你的吗？",
    );
    expect(
      stripProtocolMarkers(
        "Use `<!-- GOAL_COMPLETE -->` inside code.\n```html\n<!-- GOAL_COMPLETE -->\n```\n<!-- GOAL_COMPLETE -->",
      ),
    ).toBe("Use `<!-- GOAL_COMPLETE -->` inside code.\n```html\n<!-- GOAL_COMPLETE -->\n```");
    expect(stripMarkdownForSpeech("任务已完成。\n<!-- GOAL_COMPLETE -->")).toBe("任务已完成。");
  });

  it("normalizes bare URLs adjacent to Chinese punctuation without mangling markdown links or code", () => {
    expect(normalizeCjkAutolinks("已为您在默认浏览器中打开百度（https://www.baidu.com）。")).toBe(
      "已为您在默认浏览器中打开百度（<https://www.baidu.com>）。",
    );
    expect(
      normalizeCjkAutolinks(
        "参考（https://en.wikipedia.org/wiki/Rust_(programming_language)），以及 [百度](https://www.baidu.com)。",
      ),
    ).toBe(
      "参考（<https://en.wikipedia.org/wiki/Rust_(programming_language)>），以及 [百度](https://www.baidu.com)。",
    );
    expect(normalizeCjkAutolinks("代码里保留 `https://www.baidu.com）。`")).toBe(
      "代码里保留 `https://www.baidu.com）。`",
    );
    expect(sanitizeExternalHref("https://www.baidu.com）。")).toBe("https://www.baidu.com");
    expect(sanitizeExternalHref("https://www.baidu.com).")).toBe("https://www.baidu.com");
  });

  it("hardens LocalVoiceEngine download redirects, host whitelist, max size cap, and optional SHA-256 verification", async () => {
    // URL whitelist & anti-SSRF / anti-downgrade checks
    expect(
      validateVoiceModelDownloadUrl(
        "https://huggingface.co/handy-computer/whisper-base-gguf/resolve/main/whisper-base-Q8_0.gguf",
      ).hostname,
    ).toBe("huggingface.co");
    expect(validateVoiceModelDownloadUrl("https://cdn-lfs.hf.co/repos/abc").hostname).toBe(
      "cdn-lfs.hf.co",
    );
    expect(validateVoiceModelDownloadUrl("https://hf-mirror.com/foo/bar").hostname).toBe(
      "hf-mirror.com",
    );
    expect(() => validateVoiceModelDownloadUrl("http://huggingface.co/foo")).toThrow(/non-HTTPS/i);
    expect(() => validateVoiceModelDownloadUrl("https://127.0.0.1/model.gguf")).toThrow(
      /IP or local/i,
    );
    expect(() => validateVoiceModelDownloadUrl("https://169.254.169.254/latest")).toThrow(
      /IP or local/i,
    );
    expect(() => validateVoiceModelDownloadUrl("https://localhost/model.gguf")).toThrow(
      /IP or local/i,
    );
    expect(() => validateVoiceModelDownloadUrl("https://evil.example.com/model.gguf")).toThrow(
      /untrusted/i,
    );

    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-voice-sec-"));
    tempDirs.push(cacheDir);

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      // 1. Blocks downgrade / untrusted redirect targets
      fetchSpy.mockImplementation(async () => {
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:8080/evil.gguf" },
        });
      });
      const engine1 = new LocalVoiceEngine({ cacheDir });
      await expect(engine1.downloadModel("whisper-base")).rejects.toThrow(/non-HTTPS/i);
      engine1.dispose();

      // 2. Rejects responses declaring content-length above safety cap
      const baseInfo = LOCAL_VOICE_MODEL_CATALOG.find((m) => m.id === "whisper-base");
      expect(baseInfo).toBeDefined();
      const maxCap = computeMaxModelDownloadBytes(baseInfo?.sizeBytes ?? 0);
      fetchSpy.mockImplementation(async () => {
        return new Response("GGUF", {
          status: 200,
          headers: { "content-length": String(maxCap + 1024) },
        });
      });
      const engine2 = new LocalVoiceEngine({ cacheDir });
      await expect(engine2.downloadModel("whisper-base")).rejects.toThrow(/exceeds safety limit/i);
      engine2.dispose();

      // 3. Supports trusted HTTPS redirect + SHA-256 mismatch rejection & valid SHA-256 acceptance
      const validGguf = Buffer.alloc(1024 * 1024 + 16, 0);
      validGguf.write("GGUF", 0, "ascii");
      const expectedHash = crypto.createHash("sha256").update(validGguf).digest("hex");

      fetchSpy.mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("https://huggingface.co/")) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://cdn-lfs.hf.co/model/whisper-base-Q8_0.gguf" },
          });
        }
        return new Response(validGguf, {
          status: 200,
          headers: { "content-length": String(validGguf.length) },
        });
      });

      const engineBadHash = new LocalVoiceEngine({ cacheDir });
      await expect(
        engineBadHash.downloadModel("whisper-base", { expectedSha256: "0".repeat(64) }),
      ).rejects.toThrow(/SHA-256 mismatch/i);
      expect(
        fs.existsSync(path.join(cacheDir, "whisper-base", "whisper-base-Q8_0.gguf.part")),
      ).toBe(false);
      engineBadHash.dispose();

      const hookCalls: string[] = [];
      const engineGoodHash = new LocalVoiceEngine({
        cacheDir,
        verifyModelSha256: ({ actualSha256 }) => {
          hookCalls.push(actualSha256);
          return actualSha256 === expectedHash;
        },
      });
      const done = await engineGoodHash.downloadModel("whisper-base", {
        expectedSha256: expectedHash,
      });
      expect(done.status).toBe("downloaded");
      expect(hookCalls).toEqual([expectedHash]);
      engineGoodHash.dispose();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("blocks full-screen ComputerUseService screenshot when a blacklisted window is visible", async () => {
    desktopCapturerGetSourcesMock.mockResolvedValueOnce([
      {
        id: "screen:0:0",
        name: "Entire Screen",
        thumbnail: { toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" },
      },
      {
        id: "window:42:0",
        name: "1Password - Personal Vault",
        thumbnail: { toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" },
      },
    ] as never);

    const mockHost = {
      call: vi.fn(async (method: string) => {
        if (method === "computer.getPolicyState") {
          return {
            enabled: true,
            defaultMaxSteps: 5,
            defaultTtlSeconds: 60,
            hardBlockedProcesses: ["1password.exe", "keepass.exe"],
            customBlockedProcesses: [],
            activeGrant: null,
          };
        }
        if (method === "computer.checkAction") {
          return {
            allowed: true,
            code: "OK",
            reason: "Allowed",
            remainingSteps: 4,
          };
        }
        return {};
      }),
    };

    const computer = new ComputerUseService({ host: mockHost as never });
    const res = await computer.executeAction({ kind: "screenshot" });
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/1Password - Personal Vault/i);
    expect(res.capturedDataUrl).toBeUndefined();
  });
});
