import {
  ArrowLeft,
  ChevronDown,
  ClipboardPaste,
  Cpu,
  Gauge,
  Link2,
  Loader2,
  QrCode,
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
import { useMobileStore } from "../stores/mobileStore.ts";
import type { HostConnectionKind, HostProfile } from "../types/mobile.ts";
import { formatRelativeTime } from "../utils/format.ts";

export const MUMU_DEFAULT_HOST_URL = "http://10.0.2.2:39393";

interface PairingScreenProps {
  initialBaseUrl?: string;
  initialHostName?: string;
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
      return "Tunnel";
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
  reasonMessage = null,
  onCancel,
  onPaired,
}: PairingScreenProps) {
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const pairHost = useMobileStore((s) => s.pairHost);
  const selectHost = useMobileStore((s) => s.selectHost);
  const removeHost = useMobileStore((s) => s.removeHost);
  const probeHostLatency = useMobileStore((s) => s.probeHostLatency);

  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const [code, setCode] = useState("");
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
  const applyUrlRef = useRef<((rawText: string) => void) | null>(null);

  useEffect(() => {
    const bridge = getMobileBridge();
    if (!bridge.onAppUrlOpen) return;
    return bridge.onAppUrlOpen((openedUrl) => {
      applyUrlRef.current?.(openedUrl);
    });
  }, []);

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

  applyUrlRef.current = (openedUrl: string) => {
    void applyParsedInput(openedUrl, "配对深链");
  };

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

  const handleFillMuMu = () => {
    void getMobileBridge().haptic({ style: "light" });
    setBaseUrl(MUMU_DEFAULT_HOST_URL);
    if (!hostName.trim()) {
      setHostName("MuMu 宿主机");
    }
    setErrorMsg(null);
    showToast("已填入 MuMu 宿主机地址 10.0.2.2:39393", "default");
    codeInputRef.current?.focus();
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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void executePair(baseUrl, code);
  };

  const handleQuickConnectHost = async (host: HostProfile) => {
    if (!host.token) {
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
              className="porcelain-icon-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition hover:text-[var(--text-primary)] active:scale-95"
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

        {/* Primary Pairing Flow */}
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
                className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 font-mono text-[13px] text-[var(--text-primary)] outline-none transition-colors placeholder:font-sans placeholder:text-[12.5px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)]"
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
                        className={`flex h-12 items-center justify-center rounded-[12px] border font-mono text-[20px] font-bold tabular-nums transition-all ${
                          isActiveSlot
                            ? "border-[var(--accent-brand)] bg-[var(--bg-surface)] text-[var(--accent-brand)] shadow-[0_0_0_3px_rgba(37,99,235,0.14)]"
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
                  className="absolute inset-0 h-full w-full cursor-text opacity-0"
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
              className="btn-cobalt flex h-11 w-full items-center justify-center gap-2 rounded-[13px] px-4 text-[14px] font-semibold transition active:scale-[0.985] disabled:opacity-40"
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

          {/* 3-Tile Porcelain Quick Actions */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handlePasteLink()}
                disabled={submitting}
                aria-label="粘贴配对链接"
                title="粘贴配对链接"
                className="porcelain-card flex flex-col items-center justify-center gap-1.5 rounded-[15px] px-2 py-3 text-center transition active:scale-[0.97] disabled:opacity-45"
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
                className="porcelain-card flex flex-col items-center justify-center gap-1.5 rounded-[15px] px-2 py-3 text-center transition active:scale-[0.97] disabled:opacity-45"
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

              <button
                type="button"
                onClick={handleFillMuMu}
                disabled={submitting}
                aria-label="MuMu 模拟器本机快捷填入 10.0.2.2:39393"
                title="MuMu 模拟器本机快捷填入 10.0.2.2:39393"
                className="porcelain-card flex flex-col items-center justify-center gap-1.5 rounded-[15px] px-2 py-3 text-center transition active:scale-[0.97] disabled:opacity-45"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--status-success-soft)] text-[var(--status-success)]">
                  <Cpu className="h-4 w-4" />
                </span>
                <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                  MuMu 本机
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
                    className="h-9 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 font-mono text-[12px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleApplyManualLink()}
                    className="btn-cobalt h-9 shrink-0 rounded-[10px] px-3.5 text-[12px] font-semibold transition active:opacity-85"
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
              className="flex w-full items-center justify-between rounded-[10px] px-1 py-1.5 text-[12px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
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
                    className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)]"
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
                    className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)]"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </form>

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
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left active:opacity-80 disabled:opacity-60"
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
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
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
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-muted)] transition hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)]"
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
