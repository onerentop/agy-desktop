import {
  computeE2eeKeyFingerprint,
  DEFAULT_NEURAL_TTS_VOICE_ID,
  findPresetNeuralTtsVoice,
  isE2eeCryptoAvailable,
  PRESET_NEURAL_TTS_VOICES,
  type RemotePushConfig,
  SYSTEM_DEFAULT_TTS_VOICE_ID,
} from "@agy-desktop/shared";
import {
  ArrowRightLeft,
  Bell,
  Check,
  ChevronDown,
  Cloud,
  Gauge,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mic,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  Wifi,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { QuotaSummaryPanel } from "../components/QuotaSheet.tsx";
import { showToast } from "../components/ToastHost.tsx";
import { createApiClient } from "../services/apiClient.ts";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { getMobileVoiceSampleText, shouldUseDesktopNeuralVoice } from "../services/voiceService.ts";
import { hasHostAuth, useMobileStore } from "../stores/mobileStore.ts";
import type {
  HostConnectionKind,
  HostProfile,
  LiveActivityStatusResult,
  VoiceLanguageCode,
} from "../types/mobile.ts";
import {
  formatRelativeTime,
  getConnectionKindLabel,
  getConnectionStatusMeta,
} from "../utils/format.ts";
import { useThemeStore } from "../utils/theme.ts";

interface HostsScreenProps {
  onOpenPairNew: (preset?: { baseUrl?: string; name?: string }) => void;
}

function getKindPill(kind: HostConnectionKind): { label: string; className: string } {
  switch (kind) {
    case "tailscale":
      return {
        label: "Tailscale",
        className:
          "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)] border-[var(--border-accent)]",
      };
    case "tunnel":
      return {
        label: "公网",
        className:
          "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)] border-[var(--status-warning-border)]",
      };
    case "local":
      return {
        label: "Local",
        className:
          "bg-[var(--status-success-soft)] text-[var(--status-success-fg)] border-[var(--status-success-border)]",
      };
    default:
      return {
        label: "LAN",
        className:
          "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-hairline)]",
      };
  }
}

function getLatencyBadgeClass(ms: number): string {
  if (ms < 50) {
    return "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]";
  }
  if (ms <= 200) {
    return "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]";
  }
  return "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]";
}

function getLatencyTextClass(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "text-[var(--text-muted)]";
  if (ms < 50) return "text-[var(--status-success-fg)]";
  if (ms <= 200) return "text-[var(--status-warning-fg)]";
  return "text-[var(--status-error-fg)]";
}

type MobileCapabilityKey = keyof ReturnType<typeof useMobileStore.getState>["capabilities"];

const CAPABILITY_ITEMS: ReadonlyArray<{ key: MobileCapabilityKey; label: string }> = [
  { key: "projects", label: "项目" },
  { key: "models", label: "模型" },
  { key: "createSession", label: "新建会话" },
  { key: "updateSession", label: "配置更新" },
  { key: "diff", label: "只读 Diff" },
  { key: "plans", label: "Plan" },
  { key: "approvals", label: "审批" },
  { key: "translateThought", label: "中文思考" },
  { key: "voiceTranscribe", label: "语音听写" },
  { key: "voiceSynthesize", label: "神经音色" },
  { key: "attachments", label: "附件上传" },
  { key: "quota", label: "额度查询" },
  { key: "promptQueue", label: "排队引导" },
  { key: "contextPicker", label: "上下文补全" },
  { key: "snapshots", label: "快照回滚" },
  { key: "files", label: "文件浏览" },
  { key: "bgProcesses", label: "后台日志" },
  { key: "worktree", label: "Worktree" },
  { key: "gitCommit", label: "Git 提交" },
  { key: "preview", label: "本地预览" },
  { key: "visualRenders", label: "内联图表" },
];

export function HostsScreen({ onOpenPairNew }: HostsScreenProps) {
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const relayAccount = useMobileStore((s) => s.relayAccount);
  const relayHosts = useMobileStore((s) => s.relayHosts);
  const relayLoading = useMobileStore((s) => s.relayLoading);
  const refreshRelayHosts = useMobileStore((s) => s.refreshRelayHosts);
  const connectRelayHost = useMobileStore((s) => s.connectRelayHost);
  const logoutRelay = useMobileStore((s) => s.logoutRelay);
  const connectionStatus = useMobileStore((s) => s.connectionStatus);
  const connectionError = useMobileStore((s) => s.connectionError);
  const activeRouteUrl = useMobileStore((s) => s.activeRouteUrl);
  const activeRouteKind = useMobileStore((s) => s.activeRouteKind);
  const activeRouteUpgraded = useMobileStore((s) => s.activeRouteUpgraded);
  const deviceLabel = useMobileStore((s) => s.deviceLabel);
  const capabilities = useMobileStore((s) => s.capabilities);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const syncing = useMobileStore((s) => s.syncing);

  const selectHost = useMobileStore((s) => s.selectHost);
  const removeHost = useMobileStore((s) => s.removeHost);
  const probeHostLatency = useMobileStore((s) => s.probeHostLatency);
  const setHostPreferDirectLan = useMobileStore((s) => s.setHostPreferDirectLan);
  const syncAll = useMobileStore((s) => s.syncAll);
  const reconnectSse = useMobileStore((s) => s.reconnectSse);
  const logoutActiveHost = useMobileStore((s) => s.logoutActiveHost);

  const voiceEngine = useMobileStore((s) => s.voiceEngine);
  const voiceLanguage = useMobileStore((s) => s.voiceLanguage);
  const voiceTtsRate = useMobileStore((s) => s.voiceTtsRate);
  const voiceTtsVoice = useMobileStore((s) => s.voiceTtsVoice);
  const speakingBlockId = useMobileStore((s) => s.speakingBlockId);
  const setVoiceEngine = useMobileStore((s) => s.setVoiceEngine);
  const setVoiceLanguage = useMobileStore((s) => s.setVoiceLanguage);
  const setVoiceTtsRate = useMobileStore((s) => s.setVoiceTtsRate);
  const setVoiceTtsVoice = useMobileStore((s) => s.setVoiceTtsVoice);
  const speakBlock = useMobileStore((s) => s.speakBlock);
  const [ttsPickerOpen, setTtsPickerOpen] = useState(false);
  const notificationPrefs = useMobileStore((s) => s.notificationPrefs);
  const setNotificationPrefs = useMobileStore((s) => s.setNotificationPrefs);

  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const palette = useThemeStore((s) => s.palette);
  const setPalette = useThemeStore((s) => s.setPalette);

  const [probingId, setProbingId] = useState<string | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [barkPush, setBarkPush] = useState<RemotePushConfig>({
    barkEnabled: false,
    barkUrl: "",
    onApproval: true,
    onComplete: true,
    onError: true,
    onlyWhenOffline: false,
  });
  const [barkLoading, setBarkLoading] = useState(false);
  const [barkSaving, setBarkSaving] = useState(false);
  const [barkTesting, setBarkTesting] = useState(false);
  const [liveActivityStatus, setLiveActivityStatus] = useState<LiveActivityStatusResult | null>(
    null,
  );
  const [liveTesting, setLiveTesting] = useState(false);
  const liveTestTimerRef = useRef<number | null>(null);
  const [e2eeFingerprints, setE2eeFingerprints] = useState<Record<string, string>>({});
  const attemptedE2eeKeysRef = useRef<Set<string>>(new Set());

  const clearLiveTestTimer = useCallback(() => {
    if (liveTestTimerRef.current !== null) {
      window.clearTimeout(liveTestTimerRef.current);
      liveTestTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearLiveTestTimer();
    };
  }, [clearLiveTestTimer]);

  useEffect(() => {
    if (notificationPrefs.liveActivity === false) {
      clearLiveTestTimer();
    }
  }, [notificationPrefs.liveActivity, clearLiveTestTimer]);

  const mobileBridge = getMobileBridge();
  const isAndroidNative = mobileBridge.mode === "native" && mobileBridge.platform === "android";

  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;
  const activeHostAuthed = hasHostAuth(activeHost);
  const canRemotePush = Boolean(capabilities.remotePush && activeHostAuthed);

  useEffect(() => {
    if (!isAndroidNative || !mobileBridge.getLiveActivityStatus) return;
    let cancelled = false;
    const refreshStatus = () => {
      void mobileBridge
        .getLiveActivityStatus?.()
        .then((status) => {
          if (!cancelled && status) {
            setLiveActivityStatus(status);
          }
        })
        .catch(() => {
          // ignore older native binary
        });
    };
    refreshStatus();
    const unsubResume = mobileBridge.onAppResume(refreshStatus);
    return () => {
      cancelled = true;
      unsubResume();
    };
  }, [isAndroidNative, mobileBridge]);

  useEffect(() => {
    if (!isE2eeCryptoAvailable()) return;
    const pubKeys = new Set<string>();
    for (const h of hosts) {
      if (h.e2eePublicKey) pubKeys.add(h.e2eePublicKey);
    }
    for (const rh of relayHosts) {
      if (rh.e2eePublicKey) pubKeys.add(rh.e2eePublicKey);
    }
    const missing = [...pubKeys].filter((pk) => !attemptedE2eeKeysRef.current.has(pk));
    if (missing.length === 0) return;
    for (const pk of missing) {
      attemptedE2eeKeysRef.current.add(pk);
    }
    let cancelled = false;
    void Promise.all(
      missing.map(async (pk) => {
        const fp = await computeE2eeKeyFingerprint(pk).catch(() => "");
        return [pk, fp] as const;
      }),
    ).then((pairs) => {
      if (cancelled) return;
      const patch: Record<string, string> = {};
      for (const [pk, fp] of pairs) {
        if (fp) patch[pk] = fp;
      }
      if (Object.keys(patch).length > 0) {
        setE2eeFingerprints((prev) => ({ ...prev, ...patch }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hosts, relayHosts]);

  useEffect(() => {
    if (!canRemotePush || !activeHost?.baseUrl || !activeHostAuthed) return;
    let cancelled = false;
    setBarkLoading(true);
    const client = createApiClient({
      baseUrl: activeHost.baseUrl,
      token: activeHost.token,
      e2eeHostPublicKey: activeHost.e2eePublicKey ?? null,
      relayHostId: activeHost.relayHostId ?? null,
    });
    void client
      .getPushSettings()
      .then((res) => {
        if (!cancelled && res?.push) {
          setBarkPush(res.push);
        }
      })
      .catch(() => {
        // ignore older host or transient fetch error
      })
      .finally(() => {
        if (!cancelled) setBarkLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    canRemotePush,
    activeHostAuthed,
    activeHost?.baseUrl,
    activeHost?.token,
    activeHost?.e2eePublicKey,
    activeHost?.relayHostId,
  ]);
  const connMeta = getConnectionStatusMeta(connectionStatus);
  const bridge = getMobileBridge();
  const bridgeLabel =
    bridge.mode === "native"
      ? bridge.platform === "ios"
        ? "iOS 原生桥"
        : "Android 原生桥"
      : "Web 模式";

  const activeDotClass =
    connMeta.tone === "ok"
      ? "bg-[var(--status-success)] animate-agy-breathe"
      : connMeta.tone === "warn"
        ? "bg-[var(--status-warning)] animate-agy-pulse"
        : connMeta.tone === "err"
          ? "bg-[var(--status-error)]"
          : "bg-[var(--text-muted)]";

  const handleProbe = async (hostId: string) => {
    setProbingId(hostId);
    try {
      const ms = await probeHostLatency(hostId);
      if (ms !== null) {
        showToast(`连通测速：${ms} ms`, "success");
      } else {
        showToast("无法连接到该主机", "error");
      }
    } finally {
      setProbingId(null);
    }
  };

  const handleSelectHost = async (host: HostProfile) => {
    if (host.id === activeHostId && connectionStatus === "live") {
      showToast("当前已连接该主机", "default");
      return;
    }
    if (!hasHostAuth(host)) {
      onOpenPairNew({ baseUrl: host.baseUrl, name: host.name });
      return;
    }
    setSwitchingId(host.id);
    try {
      await selectHost(host.id, { autoConnect: true });
      const status = useMobileStore.getState().connectionStatus;
      if (status === "live" || status === "connecting") {
        showToast(`已切换至 ${host.name}`, "success");
      } else {
        showToast(useMobileStore.getState().connectionError ?? "连接失败", "error");
      }
    } finally {
      setSwitchingId(null);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logoutActiveHost(true);
      showToast("已退出配对并撤销设备令牌", "default");
    } finally {
      setLoggingOut(false);
    }
  };

  const enabledCapCount = CAPABILITY_ITEMS.filter((item) => Boolean(capabilities[item.key])).length;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg-canvas)] px-4 py-4">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-6">
        {connectionError ? (
          <div
            role="alert"
            className="animate-fade-in rounded-[14px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 py-2.5 text-[12px] leading-relaxed text-[var(--status-error-fg)]"
          >
            {connectionError}
          </div>
        ) : null}

        {/* Appearance Theme Switcher Card */}
        <section className="porcelain-card flex flex-col gap-3 rounded-[16px] px-3.5 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">外观主题</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                微差极简表面 · 与桌面端同源
              </div>
            </div>
            <div className="grid shrink-0 grid-cols-2 gap-1 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={`inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
                  theme === "light"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                    : "text-[var(--text-muted)]"
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                <span>浅色</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={`inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
                  theme === "dark"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-card)]"
                    : "text-[var(--text-muted)]"
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                <span>深色</span>
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                {
                  id: "porcelain-air",
                  name: "01 · 晨雾白瓷",
                  sub: "纯净骨瓷",
                  swatch: "linear-gradient(135deg, #fbfbfd 50%, #18181b 50%)",
                },
                {
                  id: "linen-ecru",
                  name: "02 · 亚麻羊皮",
                  sub: "温润纸本",
                  swatch: "linear-gradient(135deg, #f8f6f2 50%, #b85d3b 50%)",
                },
                {
                  id: "celadon-sage",
                  name: "03 · 汝窑青瓷",
                  sub: "自然松石",
                  swatch: "linear-gradient(135deg, #f6f8f7 50%, #2f7a62 50%)",
                },
                {
                  id: "titanium-slate",
                  name: "04 · 雾银钛灰",
                  sub: "冷静金属",
                  swatch: "linear-gradient(135deg, #eef0f4 50%, #4f5bd5 50%)",
                },
              ] as const
            ).map((item) => {
              const active = palette === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPalette(item.id)}
                  className={`flex items-center gap-2.5 rounded-[11px] border px-2.5 py-2 text-left transition enabled:active:scale-[0.96] ${
                    active
                      ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  <span
                    className="h-4 w-4 shrink-0 rounded-full border border-black/15 dark:border-white/25"
                    style={{ background: item.swatch }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11.5px] font-semibold">{item.name}</span>
                    <span className="block truncate text-[10px] text-[var(--text-muted)]">
                      {item.sub}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Voice Dictation & TTS Settings Card */}
        <section className="porcelain-card flex flex-col gap-3 rounded-[16px] px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                <Mic className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  语音听写与朗读
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  转写结果默认填入草稿不自动误发
                </div>
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                capabilities.voiceTranscribe
                  ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                  : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              }`}
            >
              {capabilities.voiceTranscribe ? "桌面引擎就绪" : "本机模式"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
            <button
              type="button"
              onClick={() => setVoiceEngine("desktop")}
              className={`inline-flex h-8 items-center justify-center gap-1 rounded-[8px] px-2 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
                voiceEngine === "desktop"
                  ? "bg-[var(--bg-surface)] text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>桌面高精度</span>
            </button>
            <button
              type="button"
              onClick={() => setVoiceEngine("device")}
              className={`inline-flex h-8 items-center justify-center gap-1 rounded-[8px] px-2 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] ${
                voiceEngine === "device"
                  ? "bg-[var(--bg-surface)] text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>本机实时</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">听写语言</span>
            <div className="flex items-center gap-1">
              {(
                [
                  { code: "auto", label: "自动" },
                  { code: "zh-CN", label: "中文" },
                  { code: "en-US", label: "EN" },
                  { code: "ja-JP", label: "日本語" },
                ] as Array<{ code: VoiceLanguageCode; label: string }>
              ).map((item) => (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => setVoiceLanguage(item.code)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition enabled:active:scale-[0.96] ${
                    voiceLanguage === item.code
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Neural TTS Voice Picker (Desktop 12 Presets + Local Offline Fallback) */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                朗读音色
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  capabilities.voiceSynthesize && shouldUseDesktopNeuralVoice(voiceTtsVoice)
                    ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                    : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                {capabilities.voiceSynthesize && shouldUseDesktopNeuralVoice(voiceTtsVoice)
                  ? "桌面神经音色"
                  : shouldUseDesktopNeuralVoice(voiceTtsVoice)
                    ? "待连接桌面（当前回退本机）"
                    : "手机本机离线"}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setTtsPickerOpen((v) => !v)}
              className="flex h-9 w-full items-center justify-between gap-2 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] text-[var(--text-primary)] transition enabled:active:scale-[0.96]"
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                {shouldUseDesktopNeuralVoice(voiceTtsVoice) ? (
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                )}
                <span className="truncate font-medium">
                  {voiceTtsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID
                    ? "手机本机音色（离线）"
                    : (findPresetNeuralTtsVoice(voiceTtsVoice || DEFAULT_NEURAL_TTS_VOICE_ID)
                        ?.labelZh ?? "晓晓 · 温柔女声")}
                </span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
                  ttsPickerOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {ttsPickerOpen ? (
              <div className="flex max-h-60 flex-col gap-1 overflow-y-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5">
                <div className="px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                  桌面预置神经网络音色（12 个 · 断网自动回退本机）
                </div>
                {PRESET_NEURAL_TTS_VOICES.map((preset) => {
                  const selected =
                    voiceTtsVoice === preset.id ||
                    (!voiceTtsVoice && preset.id === DEFAULT_NEURAL_TTS_VOICE_ID);
                  const previewKey = `__voice_preview__:${preset.id}`;
                  const playingThis = speakingBlockId === previewKey;
                  return (
                    <div
                      key={preset.id}
                      className={`flex items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 transition ${
                        selected ? "bg-[var(--accent-brand-soft)]" : "hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setVoiceTtsVoice(preset.id);
                          setTtsPickerOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                            {preset.labelZh}
                          </span>
                          <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                            {preset.tagZh}
                          </span>
                        </div>
                        <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                          {preset.descZh}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`试听 ${preset.labelZh}`}
                          onClick={() =>
                            void speakBlock(
                              previewKey,
                              getMobileVoiceSampleText(preset.id, voiceLanguage),
                              preset.id,
                            )
                          }
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--accent-brand)] transition enabled:active:scale-[0.96]"
                        >
                          <Volume2
                            className={`h-3.5 w-3.5 ${playingThis ? "animate-pulse" : ""}`}
                          />
                        </button>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                        ) : (
                          <span className="h-3.5 w-3.5" />
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceTtsVoice(SYSTEM_DEFAULT_TTS_VOICE_ID);
                      setTtsPickerOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-[9px] px-2.5 py-2 text-left text-[12px] ${
                      voiceTtsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID
                        ? "bg-[var(--accent-brand-soft)] font-semibold text-[var(--accent-brand)]"
                        : "text-[var(--text-primary)]"
                    }`}
                  >
                    <span>手机本机音色（强制离线）</span>
                    {voiceTtsVoice === SYSTEM_DEFAULT_TTS_VOICE_ID ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : null}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">朗读语速</span>
            <div className="flex items-center gap-1">
              {[0.9, 1.05, 1.25, 1.4].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setVoiceTtsRate(rate)}
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-medium transition enabled:active:scale-[0.96] ${
                    Math.abs(voiceTtsRate - rate) < 0.05
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                  }`}
                >
                  {rate}x
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  void speakBlock(
                    "__voice_preview__",
                    getMobileVoiceSampleText(voiceTtsVoice, voiceLanguage),
                  )
                }
                className="ml-1 inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-primary)] transition enabled:active:scale-[0.96]"
              >
                <Volume2 className="h-3 w-3 text-[var(--accent-brand)]" />
                <span>{speakingBlockId === "__voice_preview__" ? "停止" : "试听"}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Lifecycle Push Notification Settings Card (#4) */}
        <section
          data-testid="notification-prefs-card"
          className="porcelain-card flex flex-col gap-2.5 rounded-[16px] px-3.5 py-3"
        >
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Bell className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                推送通知设置
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                按任务生命周期灵活控制手机本地推送提醒
              </div>
            </div>
          </div>

          <div className="flex flex-col divide-y divide-[var(--border-hairline)]">
            {(
              [
                {
                  key: "onApproval",
                  label: "待审批提醒",
                  desc: "权限确认、提问与新执行计划待审时通知",
                },
                {
                  key: "onComplete",
                  label: "任务完成提醒",
                  desc: "切后台或非当前会话完成本轮回复时通知",
                },
                {
                  key: "onError",
                  label: "异常报错提醒",
                  desc: "任务执行失败或触发上游异常时及时通知",
                },
                {
                  key: "liveActivity",
                  label: "流体云 / 实况进度（Android）",
                  desc: "运行或待审批时在 OPPO 流体云、状态栏与锁屏实时显示进度",
                },
              ] as Array<{
                key: keyof typeof notificationPrefs;
                label: string;
                desc: string;
              }>
            ).map((item) => {
              const enabled =
                item.key === "liveActivity"
                  ? notificationPrefs.liveActivity !== false
                  : Boolean(notificationPrefs[item.key]);
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 py-2 first:pt-1 last:pb-0.5"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={item.label}
                    onClick={() => setNotificationPrefs({ [item.key]: !enabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      enabled ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                        enabled ? "translate-x-[22px]" : "translate-x-[3px]"
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>

          {isAndroidNative ? (
            <div
              data-testid="android-live-activity-panel"
              className="mt-1 flex flex-col gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Android 16 实况通知 · OPPO 流体云
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {liveActivityStatus
                      ? liveActivityStatus.promotedSupported
                        ? liveActivityStatus.canPostNotifications &&
                          liveActivityStatus.canPostPromoted
                          ? `已就绪（Android API ${liveActivityStatus.apiLevel}，已允许实况胶囊）`
                          : "请在系统设置中允许通知与「实时更新 / 流体云」权限"
                        : `当前系统 API ${liveActivityStatus.apiLevel}，自动使用常驻进度通知兼容模式`
                      : "任务运行时自动保持后台连接并推送实况进度"}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                    liveActivityStatus?.promotedSupported &&
                    liveActivityStatus.canPostNotifications &&
                    liveActivityStatus.canPostPromoted
                      ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                      : liveActivityStatus?.promotedSupported
                        ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
                        : "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                  }`}
                >
                  {liveActivityStatus?.promotedSupported
                    ? liveActivityStatus.canPostNotifications && liveActivityStatus.canPostPromoted
                      ? "流体云就绪"
                      : "待授权"
                    : "兼容模式"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={liveTesting || notificationPrefs.liveActivity === false}
                  onClick={() => {
                    if (!mobileBridge.updateLiveActivity) return;
                    setLiveTesting(true);
                    const now = Date.now();
                    void mobileBridge
                      .updateLiveActivity({
                        phase: "running",
                        title: "AGY Remote · 流体云测试",
                        subtitle: "正在模拟 AI 调工具执行（约 12 秒后自动完成）",
                        shortText: "测试中",
                        tab: "hosts",
                        progress: 58,
                        indeterminate: false,
                        keepAlive: true,
                        startedAt: now,
                        requestPermission: true,
                      })
                      .then((res) => {
                        if (res.ok) {
                          showToast("已发送流体云演示通知，请查看顶部状态栏或锁屏", "success");
                          clearLiveTestTimer();
                          liveTestTimerRef.current = window.setTimeout(() => {
                            liveTestTimerRef.current = null;
                            void mobileBridge
                              .updateLiveActivity?.({
                                phase: "completed",
                                title: "AGY Remote · 流体云测试",
                                subtitle: "演示完成，实际任务运行时将自动实时更新进度",
                                shortText: "已完成",
                                tab: "hosts",
                                progress: 100,
                                indeterminate: false,
                                keepAlive: false,
                                startedAt: now,
                                autoDismissMs: 20_000,
                              })
                              .catch(() => {});
                          }, 12_000);
                        } else {
                          showToast(
                            res.reason === "notification_permission_denied"
                              ? "请先授予通知权限后再试"
                              : `发送失败：${res.reason || "未知原因"}`,
                            "error",
                          );
                        }
                        return mobileBridge.getLiveActivityStatus?.();
                      })
                      .then((status) => {
                        if (status) setLiveActivityStatus(status);
                      })
                      .finally(() => setLiveTesting(false));
                  }}
                  className="inline-flex h-7.5 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-45"
                >
                  <Sparkles className="h-3 w-3 text-[var(--accent-brand)]" />
                  <span>{liveTesting ? "发送中…" : "测试流体云"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void mobileBridge.openLiveActivitySettings?.().then((opened) => {
                      if (!opened) {
                        showToast("请手动在系统设置 → 通知与控制中心 → 流体云中开启");
                      }
                    });
                  }}
                  className="inline-flex h-7.5 items-center gap-1 rounded-[9px] border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 text-[11px] font-medium text-[var(--accent-brand)] transition enabled:active:scale-[0.96]"
                >
                  <Bell className="h-3 w-3" />
                  <span>去开启流体云权限</span>
                </button>
              </div>
            </div>
          ) : null}

          {canRemotePush ? (
            <div className="mt-1 space-y-2.5 border-t border-[var(--border-hairline)] pt-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    后台锁屏推送（Bark）
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    切后台或锁屏时由桌面端推送，点击通知可直达自签 App
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={barkLoading}
                  aria-checked={barkPush.barkEnabled}
                  aria-label="启用 Bark 后台推送"
                  onClick={() =>
                    setBarkPush((prev) => ({ ...prev, barkEnabled: !prev.barkEnabled }))
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                    barkPush.barkEnabled ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                      barkPush.barkEnabled ? "translate-x-[22px]" : "translate-x-[3px]"
                    }`}
                  />
                </button>
              </div>

              <input
                type="url"
                value={barkPush.barkUrl}
                onChange={(e) => setBarkPush((prev) => ({ ...prev, barkUrl: e.target.value }))}
                placeholder="https://api.day.app/你的Key（或自建 Bark 地址）"
                aria-label="Bark 推送 URL"
                className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[13px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              />

              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={barkPush.onlyWhenOffline}
                    onChange={(e) =>
                      setBarkPush((prev) => ({ ...prev, onlyWhenOffline: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
                  />
                  <span>仅手机离线时推送</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={barkTesting || !barkPush.barkUrl.trim() || !activeHostAuthed}
                    onClick={() => {
                      if (!activeHost?.baseUrl || !activeHostAuthed) return;
                      setBarkTesting(true);
                      const client = createApiClient({
                        baseUrl: activeHost.baseUrl,
                        token: activeHost.token,
                        e2eeHostPublicKey: activeHost.e2eePublicKey ?? null,
                        relayHostId: activeHost.relayHostId ?? null,
                      });
                      void client
                        .testPushSettings(barkPush.barkUrl)
                        .then((res) => {
                          showToast(
                            res.ok ? "测试推送已发送，请留意手机通知" : res.error || "测试推送失败",
                            res.ok ? "success" : "error",
                          );
                        })
                        .catch((err) => {
                          showToast(err instanceof Error ? err.message : "测试推送失败", "error");
                        })
                        .finally(() => setBarkTesting(false));
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-45"
                  >
                    <Send className="h-3 w-3" />
                    <span>{barkTesting ? "发送中…" : "测试"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={barkSaving || !activeHostAuthed}
                    onClick={() => {
                      if (!activeHost?.baseUrl || !activeHostAuthed) return;
                      setBarkSaving(true);
                      const client = createApiClient({
                        baseUrl: activeHost.baseUrl,
                        token: activeHost.token,
                        e2eeHostPublicKey: activeHost.e2eePublicKey ?? null,
                        relayHostId: activeHost.relayHostId ?? null,
                      });
                      void client
                        .updatePushSettings({
                          barkEnabled: barkPush.barkEnabled,
                          barkUrl: barkPush.barkUrl,
                          onlyWhenOffline: barkPush.onlyWhenOffline,
                          onApproval: notificationPrefs.onApproval,
                          onComplete: notificationPrefs.onComplete,
                          onError: notificationPrefs.onError,
                        })
                        .then((res) => {
                          if (res?.push) setBarkPush(res.push);
                          showToast("Bark 后台推送已保存", "success");
                        })
                        .catch((err) => {
                          showToast(err instanceof Error ? err.message : "保存失败", "error");
                        })
                        .finally(() => setBarkSaving(false));
                    }}
                    className="btn-cobalt inline-flex h-8 items-center rounded-[10px] px-3 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-45"
                  >
                    <span>{barkSaving ? "保存中…" : "保存"}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* Account & Model Quota Card */}
        <section className="porcelain-card flex flex-col gap-3 rounded-[16px] px-3.5 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Gauge className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                模型剩余额度
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                实时同步桌面端账号配额与重置周期
              </div>
            </div>
          </div>
          <QuotaSummaryPanel compact={false} />
        </section>

        {/* Overview Bento Pair */}
        <section className="grid grid-cols-2 gap-2.5">
          <div className="porcelain-card flex flex-col justify-between rounded-[16px] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">实时通道</span>
              <span className={`h-2 w-2 rounded-full ${activeDotClass}`} />
            </div>
            <div className="mt-2.5">
              <div className="truncate text-[16px] font-bold leading-tight text-[var(--text-primary)]">
                {connMeta.label}
              </div>
              <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                {activeHost
                  ? activeRouteUpgraded && activeRouteKind
                    ? `${getConnectionKindLabel(activeRouteKind)} · 已自动提速`
                    : getConnectionKindLabel(activeRouteKind ?? activeHost.connectionKind)
                  : "未选择路由"}
              </div>
            </div>
          </div>

          <div className="porcelain-card flex flex-col justify-between rounded-[16px] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">延迟与能力</span>
              <span className="rounded-full bg-[var(--accent-brand-soft)] px-2 py-0.5 font-mono text-[10px] font-bold text-[var(--accent-brand)]">
                {enabledCapCount}/{CAPABILITY_ITEMS.length}
              </span>
            </div>
            <div className="mt-2.5">
              <div
                className={`font-mono text-[17px] font-bold leading-tight tabular-nums ${getLatencyTextClass(activeHost?.latencyMs)}`}
              >
                {activeHost?.latencyMs !== null && activeHost?.latencyMs !== undefined
                  ? `${activeHost.latencyMs} ms`
                  : "未测速"}
              </div>
              <div className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">
                服务端已启能力 {enabledCapCount}/{CAPABILITY_ITEMS.length}
              </div>
            </div>
          </div>
        </section>

        {/* Multi-Host Devices List */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="m-0 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              已配对主机 · {hosts.length}
            </h2>
            <button
              type="button"
              onClick={() => onOpenPairNew()}
              className="inline-flex h-7 items-center gap-1 rounded-[8px] px-2 text-[12px] font-semibold text-[var(--accent-brand)] transition hover:bg-[var(--accent-brand-soft)] enabled:active:scale-[0.96]"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.3]" />
              <span>新增主机</span>
            </button>
          </div>

          {relayAccount ? (
            <div className="porcelain-card mb-3 space-y-2.5 rounded-[16px] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                    <Cloud className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-bold text-[var(--text-primary)]">
                      云端账号 · {relayAccount.username}
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {relayAccount.relayUrl}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={relayLoading}
                    onClick={() => {
                      void refreshRelayHosts().catch((err) => {
                        showToast(err instanceof Error ? err.message : String(err), "error");
                      });
                    }}
                    aria-label="刷新云端主机"
                    className="porcelain-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-[9px] transition enabled:active:scale-[0.96] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${relayLoading ? "animate-spin text-[var(--accent-brand)]" : ""}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      logoutRelay();
                      showToast("已退出云端中继账号", "default");
                    }}
                    aria-label="退出云端账号"
                    className="porcelain-icon-btn inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-muted)] transition hover:text-[var(--status-error)] enabled:active:scale-[0.96]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {relayHosts.length > 0 ? (
                <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
                  {relayHosts.map((rh) => (
                    <div
                      key={rh.hostId}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Monitor className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            rh.online ? "bg-[var(--status-success)]" : "bg-[var(--text-muted)]"
                          }`}
                        />
                        <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                          {rh.name}
                        </span>
                        {rh.e2eePublicKey ? (
                          <span
                            title={
                              e2eeFingerprints[rh.e2eePublicKey]
                                ? `E2EE 安全指纹：${e2eeFingerprints[rh.e2eePublicKey]}`
                                : "已启用端到端加密 (E2EE)"
                            }
                            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--status-success-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--status-success-fg)]"
                          >
                            <Lock className="h-2.5 w-2.5" />
                            <span>{e2eeFingerprints[rh.e2eePublicKey] || "E2EE"}</span>
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        disabled={!rh.online}
                        onClick={() => {
                          void connectRelayHost(rh)
                            .then((ok) => {
                              showToast(
                                ok ? `已切换到云端主机 ${rh.name}` : "连接失败，请确认桌面端在线",
                                ok ? "success" : "error",
                              );
                            })
                            .catch((err) => {
                              showToast(err instanceof Error ? err.message : String(err), "error");
                            });
                        }}
                        className="shrink-0 rounded-[8px] bg-[var(--accent-brand-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-brand)] transition enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {rh.online ? "直连" : "离线"}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {hosts.length === 0 ? (
            <div className="porcelain-card rounded-[16px] px-4 py-7 text-center">
              <p className="m-0 text-[13px] text-[var(--text-secondary)]">尚未保存任何桌面主机</p>
              <button
                type="button"
                onClick={() => onOpenPairNew()}
                className="btn-cobalt mt-3 inline-flex h-9 items-center gap-1.5 rounded-[11px] px-4 text-[12.5px] font-semibold transition enabled:active:scale-[0.96]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>配对第一台主机</span>
              </button>
            </div>
          ) : (
            <div className="porcelain-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[16px]">
              {hosts.map((host) => {
                const isCurrent = host.id === activeHostId;
                const isSwitching = switchingId === host.id;
                const isProbing = probingId === host.id;
                const kindPill = getKindPill(host.connectionKind);

                const rowDotClass = isCurrent
                  ? activeDotClass
                  : host.token
                    ? "bg-[var(--status-success)]"
                    : "bg-[var(--text-muted)]";

                return (
                  <div
                    key={host.id}
                    className={`relative flex flex-col gap-2 px-3.5 py-3 transition-colors ${
                      isCurrent ? "bg-[var(--accent-brand-soft)]" : ""
                    }`}
                  >
                    {isCurrent ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-[var(--accent-brand)]"
                      />
                    ) : null}

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSelectHost(host)}
                        disabled={isSwitching}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left transition enabled:active:scale-[0.96] disabled:opacity-60"
                      >
                        <span className={`h-2 w-2 shrink-0 rounded-full ${rowDotClass}`} />
                        <span className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                          {host.name}
                        </span>
                        <span
                          className={`shrink-0 rounded-[6px] border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${kindPill.className}`}
                        >
                          {kindPill.label}
                        </span>
                        {host.e2eePublicKey ? (
                          <span
                            title={
                              e2eeFingerprints[host.e2eePublicKey]
                                ? `E2EE 安全指纹：${e2eeFingerprints[host.e2eePublicKey]}`
                                : "已启用端到端加密 (E2EE)"
                            }
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-[6px] bg-[var(--status-success-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-[var(--status-success-fg)]"
                          >
                            <Lock className="h-2.5 w-2.5" />
                            <span>{e2eeFingerprints[host.e2eePublicKey] || "E2EE"}</span>
                          </span>
                        ) : null}
                        {isCurrent ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[6px] bg-[var(--accent-brand)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                            <Check className="h-2.5 w-2.5 stroke-[2.8]" />
                            <span>{connectionStatus === "live" ? "已连接" : "当前"}</span>
                          </span>
                        ) : null}
                      </button>

                      {host.latencyMs !== null ? (
                        <span
                          className={`shrink-0 rounded-[6px] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${getLatencyBadgeClass(host.latencyMs)}`}
                        >
                          {host.latencyMs} ms
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center justify-between gap-2 pl-4">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                        <span className="truncate font-mono">{host.baseUrl}</span>
                        <span className="shrink-0">·</span>
                        <span className="shrink-0">
                          {host.token ? formatRelativeTime(host.lastConnectedAt) : "未配对"}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-0.5">
                        {!isCurrent ? (
                          <button
                            type="button"
                            onClick={() => void handleSelectHost(host)}
                            disabled={isSwitching}
                            aria-label={host.token ? `切换至 ${host.name}` : `配对 ${host.name}`}
                            title={host.token ? "切换主机" : "去配对"}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                          >
                            {isSwitching ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                            ) : (
                              <ArrowRightLeft className="h-3.5 w-3.5" />
                            )}
                          </button>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => void handleProbe(host.id)}
                          disabled={isProbing}
                          aria-label={`测速 ${host.name}`}
                          title="连通测速"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                        >
                          {isProbing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                          ) : (
                            <Gauge className="h-3.5 w-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onOpenPairNew({ baseUrl: host.baseUrl, name: host.name })}
                          aria-label={`重新配对 ${host.name}`}
                          title="重新配对"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            removeHost(host.id);
                            showToast(`已删除主机 ${host.name}`, "default");
                          }}
                          aria-label={`删除 ${host.name}`}
                          title="删除主机"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition hover:bg-[var(--status-error-soft)] hover:text-[var(--status-error)] enabled:active:scale-[0.96]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Security & Capabilities */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="m-0 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              安全策略与能力矩阵
            </h2>
            {activeHost ? (
              <span className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                {activeHost.name}
              </span>
            ) : null}
          </div>

          <div className="porcelain-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[16px]">
            <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
              <span className="text-[12.5px] text-[var(--text-secondary)]">连接路由</span>
              <span className="truncate text-right text-[12.5px] font-medium text-[var(--text-primary)]">
                {activeHost
                  ? activeRouteUpgraded && activeRouteKind
                    ? `${getConnectionKindLabel(activeRouteKind)}（已从公网自动提速）`
                    : getConnectionKindLabel(activeRouteKind ?? activeHost.connectionKind)
                  : "未选择"}
                <span className="text-[var(--text-muted)]"> · {bridgeLabel}</span>
              </span>
            </div>

            {activeHost && activeHost.connectionKind === "tunnel" ? (
              <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-[12.5px] text-[var(--text-secondary)]">
                    同 Wi-Fi 自动局域网直连
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {activeRouteUpgraded && activeRouteUrl
                      ? `当前直连：${activeRouteUrl}`
                      : activeHost.directUrls?.length
                        ? `已缓存 ${activeHost.directUrls.length} 个直连候选，出门自动回落公网`
                        : "连接公网主机后自动探测局域网 / Tailscale 直连"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={activeHost.preferDirectLan !== false}
                  aria-label="同 Wi-Fi 自动局域网直连"
                  onClick={() =>
                    setHostPreferDirectLan(activeHost.id, activeHost.preferDirectLan === false)
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    activeHost.preferDirectLan !== false
                      ? "bg-[var(--accent-brand)]"
                      : "bg-[var(--bg-active)]"
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                      activeHost.preferDirectLan !== false
                        ? "translate-x-[22px]"
                        : "translate-x-[3px]"
                    }`}
                  />
                </button>
              </div>
            ) : null}

            <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
              <span className="text-[12.5px] text-[var(--text-secondary)]">本机标识</span>
              <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
                {deviceLabel || "未命名设备"}
              </span>
            </div>

            <div className="flex min-h-[44px] items-center justify-between gap-3 px-3.5 py-2.5">
              <span className="text-[12.5px] text-[var(--text-secondary)]">远程 Full Access</span>
              {allowRemoteFullAccess ? (
                <span className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--status-warning-fg)]">
                  <ShieldAlert className="h-3 w-3" />
                  <span>已允许远程放行</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--status-success-fg)]">
                  <Lock className="h-3 w-3" />
                  <span>受桌面策略保护</span>
                </span>
              )}
            </div>

            <div className="px-3.5 py-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12.5px] text-[var(--text-secondary)]">服务端能力</span>
                <span className="font-mono text-[11px] font-semibold text-[var(--accent-brand)]">
                  {enabledCapCount}/{CAPABILITY_ITEMS.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CAPABILITY_ITEMS.map((item) => {
                  const enabled = Boolean(capabilities[item.key]);
                  return (
                    <span
                      key={item.key}
                      className={`inline-flex items-center gap-1.5 rounded-[8px] border px-2 py-1 text-[11px] font-medium leading-none ${
                        enabled
                          ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)] line-through"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          enabled ? "bg-[var(--accent-brand)]" : "bg-[var(--text-muted)]"
                        }`}
                      />
                      <span>{item.label}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Actions */}
        <section className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                void syncAll().then(() => showToast("已同步全部远程状态", "success"));
              }}
              disabled={syncing || !activeHostAuthed}
              className="porcelain-card flex h-10 items-center justify-center gap-1.5 rounded-[12px] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-[var(--accent-brand)] ${syncing ? "animate-spin" : ""}`}
              />
              <span>全量同步</span>
            </button>

            <button
              type="button"
              onClick={() => {
                reconnectSse();
                showToast("已触发实时通道重连", "default");
              }}
              disabled={!activeHostAuthed}
              className="porcelain-card flex h-10 items-center justify-center gap-1.5 rounded-[12px] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
            >
              <Wifi className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
              <span>重连实时流</span>
            </button>
          </div>

          {activeHostAuthed ? (
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="flex h-10 w-full items-center justify-center gap-1.5 rounded-[12px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-4 text-[12.5px] font-semibold text-[var(--status-error-fg)] transition enabled:active:scale-[0.96] disabled:opacity-45"
            >
              {loggingOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              <span>退出配对并吊销令牌</span>
            </button>
          ) : null}
        </section>
      </div>
    </div>
  );
}
