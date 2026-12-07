import {
  computeE2eeKeyFingerprint,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  isE2eeCryptoAvailable,
} from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  Clock,
  Gauge,
  ListChecks,
  Loader2,
  LogOut,
  Plug,
  RefreshCw,
  Wifi,
  Wrench,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { QuotaSummaryPanel } from "../components/QuotaSheet.tsx";
import { showToast } from "../components/ToastHost.tsx";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { hasHostAuth, useMobileStore } from "../stores/mobileStore.ts";
import type { HostProfile } from "../types/mobile.ts";
import { getConnectionKindLabel, getConnectionStatusMeta } from "../utils/format.ts";
import { AppearanceCard, VoiceSettingsCard } from "./hosts/AppearanceAndVoiceCards.tsx";
import { CAPABILITY_ITEMS, getLatencyTextClass } from "./hosts/hostConstants.ts";
import { LongTermMemoryCard } from "./hosts/LongTermMemoryCard.tsx";
import { MobileFleetCard } from "./hosts/MobileFleetCard.tsx";
import { NotificationAndPushCard } from "./hosts/NotificationAndPushCard.tsx";
import { PairedHostsSection } from "./hosts/PairedHostsSection.tsx";
import { SecurityAndCapabilitiesCard } from "./hosts/SecurityAndCapabilitiesCard.tsx";

const LazyMobileReviewQueueSheet = lazy(() => import("./ops/MobileReviewQueueSheet.tsx"));
const LazyMobileRoutinesSheet = lazy(() => import("./ops/MobileRoutinesSheet.tsx"));
const LazyMobileSubagentsSheet = lazy(() => import("./ops/MobileSubagentsSheet.tsx"));
const LazyMobileMcpSheet = lazy(() => import("./ops/MobileMcpSheet.tsx"));

type OpsSheetKind = "review" | "routines" | "subagents" | "mcp";

interface HostsScreenProps {
  onOpenPairNew: (preset?: { baseUrl?: string; name?: string }) => void;
}

export function HostsScreen({ onOpenPairNew }: HostsScreenProps) {
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const relayHosts = useMobileStore((s) => s.relayHosts);
  const connectionStatus = useMobileStore((s) => s.connectionStatus);
  const connectionError = useMobileStore((s) => s.connectionError);
  const activeRouteKind = useMobileStore((s) => s.activeRouteKind);
  const activeRouteUpgraded = useMobileStore((s) => s.activeRouteUpgraded);
  const capabilities = useMobileStore((s) => s.capabilities);
  const syncing = useMobileStore((s) => s.syncing);
  const ltmConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const projects = useMobileStore((s) => s.projects);

  const selectHost = useMobileStore((s) => s.selectHost);
  const probeHostLatency = useMobileStore((s) => s.probeHostLatency);
  const syncAll = useMobileStore((s) => s.syncAll);
  const reconnectSse = useMobileStore((s) => s.reconnectSse);
  const logoutActiveHost = useMobileStore((s) => s.logoutActiveHost);

  const [probingId, setProbingId] = useState<string | null>(null);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [activeOpsSheet, setActiveOpsSheet] = useState<OpsSheetKind | null>(null);
  const [e2eeFingerprints, setE2eeFingerprints] = useState<Record<string, string>>({});
  const attemptedE2eeKeysRef = useRef<Set<string>>(new Set());

  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;
  const activeHostAuthed = hasHostAuth(activeHost);
  const canRemotePush = Boolean(capabilities.remotePush && activeHostAuthed);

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
  const effectiveLtm = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const ltmBots = effectiveLtm.bots.length > 0 ? effectiveLtm.bots : [DEFAULT_MEMORY_BOT_PROFILE];
  const ltmEnabledBotsCount = ltmBots.filter((b) => b.memoryEnabled).length;
  const ltmActiveProjects = projects.filter((p) => !p.archived);
  const ltmEnabledProjectsCount = ltmActiveProjects.filter((p) => p.longTermMemoryEnabled).length;
  const ltmHasUrl = effectiveLtm.baseUrl.trim().length > 0;
  const ltmActiveGlobal = Boolean(effectiveLtm.enabled && ltmHasUrl);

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

        <AppearanceCard />

        <VoiceSettingsCard />

        <NotificationAndPushCard
          activeHost={activeHost}
          activeHostAuthed={activeHostAuthed}
          canRemotePush={canRemotePush}
        />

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

          {activeHostAuthed ? (
            <button
              type="button"
              onClick={() => {
                if (typeof document !== "undefined") {
                  document
                    .getElementById("mobile-ltm-card")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                }
              }}
              className="porcelain-card col-span-2 flex items-center justify-between gap-3 rounded-[16px] px-3.5 py-3 text-left transition-colors enabled:active:scale-[0.98]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                    ltmActiveGlobal
                      ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                      : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                  }`}
                >
                  <Brain className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      长期记忆总览
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        ltmActiveGlobal
                          ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                          : ltmHasUrl
                            ? "bg-[var(--bg-active)] text-[var(--text-muted)]"
                            : "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
                      }`}
                    >
                      {ltmActiveGlobal ? "已开启" : ltmHasUrl ? "已暂停" : "未配置地址"}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                    <span className="font-mono tabular-nums">
                      Bots {ltmEnabledBotsCount}/{ltmBots.length}
                    </span>
                    <span className="opacity-45">·</span>
                    <span className="font-mono tabular-nums">
                      项目 {ltmEnabledProjectsCount}/{ltmActiveProjects.length}
                    </span>
                    {ltmActiveGlobal ? (
                      <>
                        <span className="opacity-45">·</span>
                        <span>
                          {[
                            effectiveLtm.autoRecall ? "召回" : null,
                            effectiveLtm.autoRetain ? "沉淀" : null,
                            effectiveLtm.mcpToolsEnabled ? "MCP" : null,
                          ]
                            .filter(Boolean)
                            .join("/") || "手动"}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
              <span className="shrink-0 text-[11.5px] font-medium text-[var(--accent-brand)]">
                管理
              </span>
            </button>
          ) : null}
        </section>

        <PairedHostsSection
          activeDotClass={activeDotClass}
          e2eeFingerprints={e2eeFingerprints}
          probingId={probingId}
          switchingId={switchingId}
          onOpenPairNew={onOpenPairNew}
          onSelectHost={handleSelectHost}
          onProbeHost={handleProbe}
        />

        <LongTermMemoryCard activeHostAuthed={activeHostAuthed} />

        <MobileFleetCard activeHostAuthed={activeHostAuthed} />

        {/* Remote Workbench & Automation Quick Entry Card */}
        <section className="porcelain-card flex flex-col gap-3 rounded-[16px] px-3.5 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                <Wrench className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  远程工作台与自动化
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  审阅队列、定时与事件触发、子代理与 MCP 运维
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!activeHostAuthed}
              onClick={() => setActiveOpsSheet("review")}
              className="flex min-h-[64px] flex-col items-start justify-between gap-1.5 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-left transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <ListChecks className="h-4 w-4 text-[var(--accent-brand)]" />
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Review Queue
                </div>
                <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                  检查、建 PR 与合并
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={!activeHostAuthed}
              onClick={() => setActiveOpsSheet("routines")}
              className="flex min-h-[64px] flex-col items-start justify-between gap-1.5 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-left transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <Clock className="h-4 w-4 text-[var(--accent-brand)]" />
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                  定时与事件触发
                </div>
                <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                  定时任务与触发器
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={!activeHostAuthed}
              onClick={() => setActiveOpsSheet("subagents")}
              className="flex min-h-[64px] flex-col items-start justify-between gap-1.5 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-left transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <Bot className="h-4 w-4 text-[var(--accent-brand)]" />
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                  子代理与 Worktree
                </div>
                <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                  Worker 与分支状态
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={!activeHostAuthed}
              onClick={() => setActiveOpsSheet("mcp")}
              className="flex min-h-[64px] flex-col items-start justify-between gap-1.5 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-left transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <Plug className="h-4 w-4 text-[var(--accent-brand)]" />
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                  MCP 服务器
                </div>
                <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                  启停开关与连通测试
                </div>
              </div>
            </button>
          </div>
        </section>

        <SecurityAndCapabilitiesCard
          activeHost={activeHost}
          bridgeLabel={bridgeLabel}
          enabledCapCount={enabledCapCount}
        />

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

      {activeOpsSheet === "review" ? (
        <Suspense fallback={null}>
          <LazyMobileReviewQueueSheet open onClose={() => setActiveOpsSheet(null)} />
        </Suspense>
      ) : null}

      {activeOpsSheet === "routines" ? (
        <Suspense fallback={null}>
          <LazyMobileRoutinesSheet open onClose={() => setActiveOpsSheet(null)} />
        </Suspense>
      ) : null}

      {activeOpsSheet === "subagents" ? (
        <Suspense fallback={null}>
          <LazyMobileSubagentsSheet open onClose={() => setActiveOpsSheet(null)} />
        </Suspense>
      ) : null}

      {activeOpsSheet === "mcp" ? (
        <Suspense fallback={null}>
          <LazyMobileMcpSheet open onClose={() => setActiveOpsSheet(null)} />
        </Suspense>
      ) : null}
    </div>
  );
}
