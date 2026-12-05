import {
  ArrowLeft,
  ChevronDown,
  ClipboardPaste,
  Cloud,
  Gauge,
  Link2,
  Loader2,
  LogOut,
  Monitor,
  QrCode,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { type ClipboardEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { showToast } from "../components/ToastHost.tsx";
import { getMobileBridge } from "../services/nativeBridge.ts";
import {
  inferConnectionKind,
  normalizePairingCode,
  parsePairInput,
} from "../services/pairLinkParser.ts";
import type { RelayRemoteHost } from "../services/relayClient.ts";
import { hasHostAuth, useMobileStore } from "../stores/mobileStore.ts";
import type { HostConnectionKind, HostProfile } from "../types/mobile.ts";
import { formatRelativeTime } from "../utils/format.ts";

interface PairingScreenProps {
  initialBaseUrl?: string;
  initialHostName?: string;
  initialCode?: string;
  initialMode?: "cloud" | "direct";
  deepLinkSeq?: number;
  reasonMessage?: string | null;
  onCancel?: () => void;
  onPaired?: () => void;
}

const OTP_SLOTS = [0, 1, 2, 3, 4, 5] as const;

function getShortKindBadge(kind: HostConnectionKind): string {
  switch (kind) {
    case "lan":
      return "LAN";
    case "tailscale":
      return "Tailscale";
    case "tunnel":
      return "公网";
    case "local":
      return "Local";
  }
}

function getLatencyToneClass(ms: number | null): string {
  if (ms === null) return "text-[var(--text-muted)]";
  if (ms < 50) return "text-[var(--status-success-fg)]";
  if (ms <= 200) return "text-[var(--status-warning-fg)]";
  return "text-[var(--status-error-fg)]";
}

export function PairingScreen({
  initialBaseUrl = "",
  initialHostName = "",
  initialCode = "",
  initialMode,
  deepLinkSeq,
  reasonMessage = null,
  onCancel,
  onPaired,
}: PairingScreenProps) {
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const relayAccount = useMobileStore((s) => s.relayAccount);
  const relayHosts = useMobileStore((s) => s.relayHosts);
  const relayLoading = useMobileStore((s) => s.relayLoading);
  const relayError = useMobileStore((s) => s.relayError);
  const loginRelay = useMobileStore((s) => s.loginRelay);
  const refreshRelayHosts = useMobileStore((s) => s.refreshRelayHosts);
  const connectRelayHost = useMobileStore((s) => s.connectRelayHost);
  const logoutRelay = useMobileStore((s) => s.logoutRelay);
  const pairHost = useMobileStore((s) => s.pairHost);
  const selectHost = useMobileStore((s) => s.selectHost);
  const removeHost = useMobileStore((s) => s.removeHost);
  const probeHostLatency = useMobileStore((s) => s.probeHostLatency);

  const [authTab, setAuthTab] = useState<"cloud" | "direct">(
    initialMode ?? (initialBaseUrl.trim() || initialCode.trim() ? "direct" : "cloud"),
  );
  const [relayUrl, setRelayUrl] = useState(relayAccount?.relayUrl ?? "");
  const [relayUsername, setRelayUsername] = useState(relayAccount?.username ?? "");
  const [relayPassword, setRelayPassword] = useState("");
  const [relayRegisterMode, setRelayRegisterMode] = useState(false);
  const [connectingRelayHostId, setConnectingRelayHostId] = useState<string | null>(null);

  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const [code, setCode] = useState(initialCode);
  const [codeFocused, setCodeFocused] = useState(false);
  const [hostName, setHostName] = useState(initialHostName);
  const [deviceLabel, setDeviceLabel] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(initialHostName.trim()));
  const [submitting, setSubmitting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [probingHostId, setProbingHostId] = useState<string | null>(null);
  const [switchingHostId, setSwitchingHostId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(reasonMessage);
  const [manualLinkOpen, setManualLinkOpen] = useState(false);
  const [manualLinkText, setManualLinkText] = useState("");

  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const executePairRef = useRef<
    ((targetUrl: string, targetCode: string, customName?: string) => Promise<void>) | null
  >(null);
  const handledDeepLinkSeqRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (authTab === "cloud" && relayAccount) {
      void refreshRelayHosts().catch(() => {});
    }
  }, [authTab, relayAccount, refreshRelayHosts]);

  useEffect(() => {
    if (!deepLinkSeq || handledDeepLinkSeqRef.current === deepLinkSeq) return;
    handledDeepLinkSeqRef.current = deepLinkSeq;
    setAuthTab("direct");
    setErrorMsg(null);
    if (initialBaseUrl.trim()) {
      setBaseUrl(initialBaseUrl.trim());
    }
    const cleanCode = normalizePairingCode(initialCode);
    if (cleanCode) {
      setCode(cleanCode);
    }
    if (initialBaseUrl.trim() && cleanCode) {
      showToast("已从配对深链识别地址与配对码，正在自动配对…", "success");
      void executePairRef.current?.(initialBaseUrl.trim(), cleanCode);
    } else if (initialBaseUrl.trim()) {
      showToast("已从配对深链填入主机地址，请输入 6 位配对码", "default");
      codeInputRef.current?.focus();
    } else if (cleanCode) {
      showToast("已从配对深链填入 6 位配对码", "default");
    }
  }, [deepLinkSeq, initialBaseUrl, initialCode]);

  const inferredKind = baseUrl.trim() ? inferConnectionKind(baseUrl.trim()) : null;
  const activeOtpIndex = Math.min(code.length, 5);

  const executePair = async (targetUrl: string, targetCode: string, customName?: string) => {
    const cleanUrl = targetUrl.trim();
    const cleanCode = normalizePairingCode(targetCode);
    if (!cleanUrl) {
      setErrorMsg("请先填写 AGY Desktop 主机地址");
      return;
    }
    if (!cleanCode) {
      setErrorMsg("请输入 6 位数字配对码");
      codeInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await pairHost({
        baseUrl: cleanUrl,
        code: cleanCode,
        name: (customName ?? hostName).trim() || undefined,
        deviceLabel: deviceLabel.trim() || undefined,
        connectionKind: inferConnectionKind(cleanUrl),
      });
      showToast("配对成功，已连接桌面端", "success");
      onPaired?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const applyParsedInput = async (rawText: string, sourceLabel: string) => {
    const parsed = parsePairInput(rawText);
    if (!parsed.baseUrl && !parsed.code) {
      showToast(`${sourceLabel}中未识别到有效主机地址或 6 位配对码`, "warn");
      return false;
    }

    const nextUrl = parsed.baseUrl ?? baseUrl;
    const nextCode = parsed.code ?? code;
    if (parsed.baseUrl) setBaseUrl(parsed.baseUrl);
    if (parsed.code) setCode(parsed.code);
    setErrorMsg(null);

    if (parsed.baseUrl && parsed.code) {
      showToast(`已从${sourceLabel}识别地址与配对码，正在自动配对…`, "success");
      await executePair(nextUrl, nextCode);
      return true;
    }

    if (parsed.baseUrl) {
      showToast("已填入主机地址，请输入 6 位配对码", "default");
      codeInputRef.current?.focus();
    } else if (parsed.code) {
      showToast("已填入 6 位配对码", "default");
    }
    return true;
  };

  executePairRef.current = executePair;

  const handlePasteLink = async () => {
    void getMobileBridge().haptic({ style: "light" });
    try {
      const clipText = await navigator.clipboard?.readText();
      if (clipText?.trim()) {
        const ok = await applyParsedInput(clipText, "剪贴板");
        if (ok) return;
      } else {
        showToast("剪贴板为空，可在下方粘贴配对链接", "warn");
      }
    } catch {
      showToast("无法直接读取剪贴板，请在下方输入框长按粘贴", "warn");
    }
    setManualLinkOpen(true);
  };

  const handleApplyManualLink = async () => {
    if (!manualLinkText.trim()) return;
    const ok = await applyParsedInput(manualLinkText, "配对链接");
    if (ok) {
      setManualLinkText("");
      setManualLinkOpen(false);
    }
  };

  const handleScanQr = async () => {
    setScanning(true);
    setErrorMsg(null);
    void getMobileBridge().haptic({ style: "light" });
    try {
      const res = await getMobileBridge().scanQrCode();
      if (res.content?.trim()) {
        await applyParsedInput(res.content, "二维码");
        return;
      }
      if (res.cancelled) {
        if (res.reason === "permission_denied") {
          showToast("相机权限未开启，请在系统设置中允许访问相机或改用粘贴链接", "warn");
          setManualLinkOpen(true);
        } else if (res.reason === "camera_unavailable" || res.reason === "web_unsupported") {
          showToast("当前环境不支持相机扫码，请使用「粘贴配对链接」或输入 6 位码", "warn");
          setManualLinkOpen(true);
        } else if (res.reason && res.reason !== "user_cancelled") {
          showToast(`扫码未完成：${res.reason}，可改用粘贴链接`, "warn");
        }
      }
    } catch {
      showToast("扫码不可用，请使用「粘贴配对链接」或手动输入 6 位码", "warn");
      setManualLinkOpen(true);
    } finally {
      setScanning(false);
    }
  };

  const handleCodePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData?.getData("text") ?? "";
    if (!pasted.trim()) return;
    if (/^(https?:\/\/|agy:\/\/)/i.test(pasted.trim()) || /[?#]code=/i.test(pasted)) {
      event.preventDefault();
      void applyParsedInput(pasted, "剪贴板");
    }
  };

  const handleRelayConnectHost = async (target: RelayRemoteHost) => {
    if (!target.online) {
      showToast("该电脑当前离线，请确认桌面端已连接云端中继", "warn");
      return;
    }
    setConnectingRelayHostId(target.hostId);
    setErrorMsg(null);
    void getMobileBridge().haptic({ style: "light" });
    try {
      const ok = await connectRelayHost(target);
      if (ok) {
        showToast(`已直连 ${target.name}`, "success");
        onPaired?.();
      } else {
        const err = useMobileStore.getState().connectionError;
        setErrorMsg(err ?? "连接桌面端失败，请检查桌面端状态");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showToast(msg, "error");
    } finally {
      setConnectingRelayHostId(null);
    }
  };

  const handleRelaySubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMsg(null);
    void getMobileBridge().haptic({ style: "light" });
    try {
      const discovered = await loginRelay({
        relayUrl,
        username: relayUsername,
        password: relayPassword,
        register: relayRegisterMode,
      });
      setRelayPassword("");
      const onlineList = discovered.filter((h) => h.online);
      if (onlineList.length === 1 && onlineList[0]) {
        showToast(`登录成功，正在直连 ${onlineList[0].name}…`, "success");
        await handleRelayConnectHost(onlineList[0]);
      } else if (onlineList.length > 1) {
        showToast(`登录成功，发现 ${onlineList.length} 台在线电脑，请选择连接`, "success");
      } else {
        showToast("登录成功，暂未发现在线电脑，请在桌面端登录同一云端账号", "default");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showToast(msg, "error");
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void executePair(baseUrl, code);
  };

  const handleQuickConnectHost = async (host: HostProfile) => {
    if (!hasHostAuth(host)) {
      setBaseUrl(host.baseUrl);
      setHostName(host.name);
      setErrorMsg("该主机暂无有效配对凭证，请输入 6 位配对码重新配对");
      codeInputRef.current?.focus();
      return;
    }
    setSwitchingHostId(host.id);
    setErrorMsg(null);
    try {
      await selectHost(host.id, { autoConnect: true });
      const status = useMobileStore.getState().connectionStatus;
      if (status === "live" || status === "connecting") {
        showToast(`已切换到 ${host.name}`, "success");
        onPaired?.();
      } else {
        const err = useMobileStore.getState().connectionError;
        setErrorMsg(err ?? "无法连接该主机，请检查桌面端是否开启远程服务");
      }
    } finally {
      setSwitchingHostId(null);
    }
  };

  const handleProbe = async (hostId: string) => {
    setProbingHostId(hostId);
    try {
      const ms = await probeHostLatency(hostId);
      if (ms !== null) {
        showToast(`连通正常 · ${ms} ms`, "success");
      } else {
        showToast("主机不可达或超时", "error");
      }
    } finally {
      setProbingHostId(null);
    }
  };

  return (
    <div className="porcelain-shell-bg safe-pt safe-pb safe-px flex h-full w-full flex-col overflow-y-auto text-[var(--text-primary)]">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-8 pt-4">
        {/* Top brand / back header */}
        {onCancel ? (
          <header className="mb-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              aria-label="返回"
              className="porcelain-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
            >
              <ArrowLeft className="h-[18px] w-[18px]" />
            </button>
            <div className="min-w-0">
              <h1 className="m-0 truncate text-[16px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                配对新主机
              </h1>
              <p className="m-0 mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                支持 LAN · Tailscale · Cloudflare Tunnel
              </p>
            </div>
          </header>
        ) : (
          <header className="mb-6 flex flex-col items-center pt-6 text-center">
            <div
              aria-hidden="true"
              className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--accent-brand)] text-[22px] font-bold text-white shadow-[var(--shadow-cta)]"
            >
              <span>A</span>
              <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--status-success)]" />
            </div>
            <h1 className="m-0 text-[20px] font-bold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
              AGY Remote · 连接桌面端
            </h1>
            <p className="m-0 mt-1.5 text-[12.5px] text-[var(--text-muted)]">
              清新高效掌控你的桌面 AI 编程工作站
            </p>
          </header>
        )}

        {/* Segmented Mode Switch: Cloud Login vs LAN/QR Pairing */}
        <div
          role="tablist"
          aria-label="连接方式"
          className="porcelain-card mb-3.5 grid grid-cols-2 gap-1 rounded-[15px] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={authTab === "cloud"}
            onClick={() => {
              setAuthTab("cloud");
              setErrorMsg(null);
            }}
            className={`flex h-9 items-center justify-center gap-1.5 rounded-[11px] text-[12.5px] font-semibold transition enabled:active:scale-[0.96] ${
              authTab === "cloud"
                ? "bg-[var(--accent-brand)] text-white shadow-[var(--shadow-cta)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>云端账号直连</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authTab === "direct"}
            onClick={() => {
              setAuthTab("direct");
              setErrorMsg(null);
            }}
            className={`flex h-9 items-center justify-center gap-1.5 rounded-[11px] text-[12.5px] font-semibold transition enabled:active:scale-[0.96] ${
              authTab === "direct"
                ? "bg-[var(--accent-brand)] text-white shadow-[var(--shadow-cta)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>局域网 / 扫码</span>
          </button>
        </div>

        {/* Mode 1: Cloud Relay Login & Direct Connect */}
        {authTab === "cloud" ? (
          <div className="space-y-3.5">
            {relayAccount ? (
              <div className="porcelain-card space-y-3 rounded-[20px] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--text-primary)]">
                      <Cloud className="h-4 w-4 text-[var(--accent-brand)]" />
                      <span className="truncate">{relayAccount.username}</span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {relayAccount.relayUrl}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={relayLoading}
                      onClick={() => void refreshRelayHosts()}
                      aria-label="刷新云端电脑"
                      className="porcelain-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-[10px] transition enabled:active:scale-[0.96] disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${relayLoading ? "animate-spin text-[var(--accent-brand)]" : ""}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        logoutRelay();
                        showToast("已退出云端账号", "default");
                      }}
                      aria-label="退出云端账号"
                      className="porcelain-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--text-muted)] transition hover:text-[var(--status-error)] enabled:active:scale-[0.96]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {errorMsg || relayError ? (
                  <div
                    role="alert"
                    className="rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[12px] text-[var(--status-error-fg)]"
                  >
                    {errorMsg ?? relayError}
                  </div>
                ) : null}

                {relayHosts.length === 0 ? (
                  <div className="rounded-[12px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3.5 py-5 text-center">
                    <p className="m-0 text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {relayLoading ? "正在查找在线电脑…" : "暂未发现绑定的电脑"}
                    </p>
                    <p className="m-0 mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                      在电脑端打开「设置 → 局域网 WebUI →
                      云端中继」登录同一账号后，点击右上角刷新即可直连。
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
                    {relayHosts.map((item) => {
                      const isConnecting = connectingRelayHostId === item.hostId;
                      return (
                        <button
                          key={item.hostId}
                          type="button"
                          disabled={!item.online || Boolean(connectingRelayHostId)}
                          onClick={() => void handleRelayConnectHost(item)}
                          className="flex w-full items-center justify-between gap-2.5 px-3 py-3 text-left transition hover:bg-[var(--bg-hover)] enabled:active:scale-[0.96] disabled:opacity-55"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] ${
                                item.online
                                  ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                                  : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                              }`}
                            >
                              <Monitor className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${
                                    item.online
                                      ? "bg-[var(--status-success)]"
                                      : "bg-[var(--text-muted)]"
                                  }`}
                                />
                                <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                                  {item.name}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                {item.online
                                  ? `在线 · ${item.platform}`
                                  : `离线 · 上次在线 ${formatRelativeTime(item.lastSeenAt)}`}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`shrink-0 rounded-[9px] px-2.5 py-1 text-[11.5px] font-semibold ${
                              item.online
                                ? "bg-[var(--accent-brand)] text-white"
                                : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                            }`}
                          >
                            {isConnecting ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : item.online ? (
                              "直连"
                            ) : (
                              "离线"
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={(e) => void handleRelaySubmit(e)} className="space-y-3.5">
                <div className="porcelain-card space-y-3.5 rounded-[20px] p-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="relay-server-url"
                      className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)]"
                    >
                      <Cloud className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                      <span>自建中继域名</span>
                    </label>
                    <input
                      id="relay-server-url"
                      type="url"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={relayUrl}
                      onChange={(e) => setRelayUrl(e.target.value)}
                      placeholder="https://relay.example.com"
                      className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 font-mono text-[16px] text-[var(--text-primary)] transition-colors placeholder:font-sans placeholder:text-[13px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="relay-username"
                        className="block text-[12px] font-semibold text-[var(--text-secondary)]"
                      >
                        账号用户名
                      </label>
                      <input
                        id="relay-username"
                        type="text"
                        autoCapitalize="none"
                        autoCorrect="off"
                        autoComplete="username"
                        value={relayUsername}
                        onChange={(e) => setRelayUsername(e.target.value)}
                        placeholder="输入你的账号"
                        className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-[16px] text-[var(--text-primary)] transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="relay-password"
                        className="block text-[12px] font-semibold text-[var(--text-secondary)]"
                      >
                        密码
                      </label>
                      <input
                        id="relay-password"
                        type="password"
                        autoComplete="current-password"
                        value={relayPassword}
                        onChange={(e) => setRelayPassword(e.target.value)}
                        placeholder="输入登录密码"
                        className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-[16px] text-[var(--text-primary)] transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                      />
                    </div>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={relayRegisterMode}
                      onChange={(e) => setRelayRegisterMode(e.target.checked)}
                      className="h-4 w-4 rounded accent-[var(--accent-brand)]"
                    />
                    <span>首次使用，注册新账号</span>
                  </label>

                  {errorMsg || relayError ? (
                    <div
                      role="alert"
                      className="animate-fade-in rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[12px] leading-relaxed text-[var(--status-error-fg)]"
                    >
                      {errorMsg ?? relayError}
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    disabled={
                      relayLoading || !relayUrl.trim() || !relayUsername.trim() || !relayPassword
                    }
                    className="btn-cobalt flex h-11 w-full items-center justify-center gap-2 rounded-[12px] px-4 text-[14px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-40"
                  >
                    {relayLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>正在登录并查找电脑…</span>
                      </>
                    ) : (
                      <>
                        <Cloud className="h-4 w-4 stroke-[2.2]" />
                        <span>{relayRegisterMode ? "注册并连接电脑" : "登录并直连电脑"}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          /* Primary Pairing Flow (LAN / Tailscale / Direct QR) */
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="porcelain-card space-y-4 rounded-[20px] p-4">
              {/* Host URL input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="pair-base-url"
                    className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)]"
                  >
                    <Link2 className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                    <span>桌面端主机地址</span>
                  </label>
                  {inferredKind ? (
                    <span className="rounded-full bg-[var(--accent-brand-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-brand)]">
                      {getShortKindBadge(inferredKind)}
                    </span>
                  ) : null}
                </div>
                <input
                  id="pair-base-url"
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://192.168.1.10:39393 或 https://xxx.trycloudflare.com"
                  className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 font-mono text-[16px] text-[var(--text-primary)] transition-colors placeholder:font-sans placeholder:text-[13px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                />
              </div>

              {/* 6-digit OTP visual slots */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="pair-code-input"
                    className="text-[12px] font-semibold text-[var(--text-secondary)]"
                  >
                    6 位一次性配对码
                  </label>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    桌面端「设置 → 远程控制」
                  </span>
                </div>

                <div className="relative">
                  <div className="grid grid-cols-6 gap-2" aria-hidden="true">
                    {OTP_SLOTS.map((idx) => {
                      const digit = code[idx] ?? "";
                      const isActiveSlot = codeFocused && idx === activeOtpIndex;
                      const isFilled = digit.length > 0;
                      return (
                        <div
                          key={idx}
                          className={`flex h-12 items-center justify-center rounded-[12px] border font-mono text-[20px] font-bold tabular-nums transition-[border-color,box-shadow,background-color] ${
                            isActiveSlot
                              ? "border-[var(--accent-brand)] bg-[var(--bg-surface)] text-[var(--accent-brand)] ring-[3px] ring-[var(--accent-brand-soft)] focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                              : isFilled
                                ? "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                          }`}
                        >
                          {digit ? (
                            <span>{digit}</span>
                          ) : isActiveSlot ? (
                            <span className="animate-agy-pulse h-5 w-[2px] rounded-full bg-[var(--accent-brand)]" />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <input
                    ref={codeInputRef}
                    id="pair-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onFocus={() => setCodeFocused(true)}
                    onBlur={() => setCodeFocused(false)}
                    onPaste={handleCodePaste}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                      setCode(digits);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    aria-label="6 位一次性配对码"
                    className="absolute inset-0 h-full w-full cursor-text text-[16px] opacity-0"
                  />
                </div>
              </div>

              {errorMsg ? (
                <div
                  role="alert"
                  className="animate-fade-in rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 py-2 text-[12px] leading-relaxed text-[var(--status-error-fg)]"
                >
                  {errorMsg}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={submitting || !baseUrl.trim() || code.length !== 6}
                className="btn-cobalt flex h-11 w-full items-center justify-center gap-2 rounded-[12px] px-4 text-[14px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-40"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>正在配对并同步…</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 stroke-[2.2]" />
                    <span>配对并连接</span>
                  </>
                )}
              </button>
            </div>

            {/* 2-Tile Porcelain Quick Actions */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handlePasteLink()}
                  disabled={submitting}
                  aria-label="粘贴配对链接"
                  title="粘贴配对链接"
                  className="porcelain-card flex flex-col items-center justify-center gap-1.5 rounded-[15px] px-3 py-3 text-center transition enabled:active:scale-[0.96] disabled:opacity-45"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                    <ClipboardPaste className="h-4 w-4" />
                  </span>
                  <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                    粘贴链接
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleScanQr()}
                  disabled={submitting || scanning}
                  aria-label="原生扫码"
                  title="原生扫码"
                  className="porcelain-card flex flex-col items-center justify-center gap-1.5 rounded-[15px] px-3 py-3 text-center transition enabled:active:scale-[0.96] disabled:opacity-45"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--bg-subtle)] text-[var(--text-primary)]">
                    {scanning ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
                    ) : (
                      <QrCode className="h-4 w-4" />
                    )}
                  </span>
                  <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                    原生扫码
                  </span>
                </button>
              </div>

              {manualLinkOpen ? (
                <div className="porcelain-card animate-fade-in rounded-[15px] p-3">
                  <label
                    className="block text-[11.5px] font-medium text-[var(--text-secondary)]"
                    htmlFor="manual-pair-link"
                  >
                    粘贴完整配对链接（支持 #code / ?code / agy://pair）
                  </label>
                  <div className="mt-2 flex gap-2">
                    <input
                      id="manual-pair-link"
                      type="text"
                      value={manualLinkText}
                      onChange={(e) => setManualLinkText(e.target.value)}
                      placeholder="http://192.168.1.x:39393/#code=123456"
                      className="h-10 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleApplyManualLink()}
                      className="btn-cobalt h-10 shrink-0 rounded-[10px] px-3.5 text-[12px] font-semibold transition enabled:active:scale-[0.96]"
                    >
                      解析
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Collapsible optional metadata */}
            <div>
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className="flex w-full items-center justify-between rounded-[10px] px-1 py-1.5 text-[12px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
              >
                <span>更多选项（主机备注 / 本机设备名）</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    advancedOpen ? "rotate-180 text-[var(--accent-brand)]" : ""
                  }`}
                />
              </button>

              {advancedOpen ? (
                <div className="porcelain-card animate-fade-in mt-1.5 grid grid-cols-2 gap-2.5 rounded-[15px] p-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="pair-host-name"
                      className="block text-[11px] font-medium text-[var(--text-muted)]"
                    >
                      主机备注（可选）
                    </label>
                    <input
                      id="pair-host-name"
                      type="text"
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      placeholder="公司 Mac / 家用台式"
                      className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="pair-device-label"
                      className="block text-[11px] font-medium text-[var(--text-muted)]"
                    >
                      本机设备名（可选）
                    </label>
                    <input
                      id="pair-device-label"
                      type="text"
                      value={deviceLabel}
                      onChange={(e) => setDeviceLabel(e.target.value)}
                      placeholder="我的 iPhone / Android"
                      className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--accent-brand-soft)]"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </form>
        )}

        {/* Saved Hosts Compact Switcher */}
        {hosts.length > 0 ? (
          <section className="mt-6">
            <div className="mb-2 flex items-center justify-between px-1">
              <h2 className="m-0 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)]">
                <Server className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                <span>已保存主机 ({hosts.length})</span>
              </h2>
              <span className="text-[11px] text-[var(--text-muted)]">轻触快速切回</span>
            </div>

            <div className="porcelain-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[16px]">
              {hosts.map((host) => {
                const isActive = host.id === activeHostId;
                const isProbing = probingHostId === host.id;
                const isSwitching = switchingHostId === host.id;
                return (
                  <div
                    key={host.id}
                    className={`flex items-center gap-2 px-3.5 py-2.5 transition-colors ${
                      isActive ? "bg-[var(--accent-brand-soft)]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleQuickConnectHost(host)}
                      disabled={isSwitching}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left transition enabled:active:scale-[0.96] disabled:opacity-60"
                    >
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          host.token ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                            {host.name}
                          </span>
                          <span className="shrink-0 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--text-secondary)]">
                            {getShortKindBadge(host.connectionKind)}
                          </span>
                          {isSwitching ? (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-brand)]" />
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                          <span className="truncate font-mono">{host.baseUrl}</span>
                          <span className="shrink-0">·</span>
                          <span className="shrink-0">
                            {formatRelativeTime(host.lastConnectedAt)}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {host.latencyMs !== null ? (
                        <span
                          className={`mr-0.5 font-mono text-[11px] font-semibold tabular-nums ${getLatencyToneClass(host.latencyMs)}`}
                        >
                          {host.latencyMs}ms
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void handleProbe(host.id)}
                        disabled={isProbing}
                        aria-label={`测速 ${host.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                      >
                        {isProbing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                        ) : (
                          <Gauge className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          removeHost(host.id);
                          showToast(`已移除主机 ${host.name}`, "default");
                        }}
                        aria-label={`删除 ${host.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-muted)] transition hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)] enabled:active:scale-[0.96]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
