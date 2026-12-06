import { DEFAULT_MEMORY_BOT_PROFILE, isE2eeCryptoAvailable } from "@agy-desktop/shared";
import { Brain, Gauge, Lock, Menu, Moon, Plus, Sun } from "lucide-react";
import { useMobileStore } from "../stores/mobileStore.ts";
import { getConnectionStatusMeta } from "../utils/format.ts";
import { useThemeStore } from "../utils/theme.ts";
import { getMinQuotaPercent } from "./QuotaSheet.tsx";
import { showToast } from "./ToastHost.tsx";

export type MobileTabId = "chat" | "approvals" | "diff" | "hosts";

interface TopBarProps {
  activeTab: MobileTabId;
  controlsOpen?: boolean;
  onToggleDrawer: () => void;
  onToggleControls?: () => void;
  onOpenNewSession: () => void;
  onOpenQuota?: () => void;
  onOpenSessionActions?: () => void;
}

export function TopBar({
  activeTab,
  onToggleDrawer,
  onOpenNewSession,
  onOpenQuota,
  onOpenSessionActions,
}: TopBarProps) {
  const connectionStatus = useMobileStore((s) => s.connectionStatus);
  const reconnectSse = useMobileStore((s) => s.reconnectSse);
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const sessions = useMobileStore((s) => s.sessions);
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const transcriptSession = useMobileStore((s) => s.transcript.session);
  const isRunning = useMobileStore((s) => s.transcript.isRunning);
  const liveStream = useMobileStore((s) => s.liveStream);
  const pendingApprovalCount = useMobileStore((s) => s.pendingApprovalCount);
  const quotaData = useMobileStore((s) => s.quota.data);
  const ltmConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const projects = useMobileStore((s) => s.projects);

  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;
  const activeSession = transcriptSession ?? sessions.find((s) => s.id === activeSessionId) ?? null;
  const connMeta = getConnectionStatusMeta(connectionStatus);
  const minQuotaPct = getMinQuotaPercent(quotaData);

  // Compute global + current-session long-term memory badge state
  const ltmGlobalReady = Boolean(
    ltmConfig?.enabled && ltmConfig.provider === "hindsight" && ltmConfig.baseUrl.trim().length > 0,
  );
  const ltmBadge = (() => {
    if (!ltmGlobalReady || !ltmConfig) return null;
    const bots = ltmConfig.bots.length > 0 ? ltmConfig.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    const enabledBots = bots.filter((b) => b.memoryEnabled).length;
    const enabledProjects = projects.filter((p) => !p.archived && p.longTermMemoryEnabled).length;
    const summaryTitle = `Hindsight 长期记忆已开启 · Bots ${enabledBots}/${bots.length} · 项目 ${enabledProjects}`;

    if (activeSession?.botId) {
      const bot = bots.find((b) => b.id === activeSession.botId);
      if (bot?.memoryEnabled) {
        if (activeSession.memoryPaused) {
          return {
            label: "记忆暂停",
            tone: "paused" as const,
            title: `${summaryTitle}（当前会话已暂停）`,
          };
        }
        return {
          label: "记忆中",
          tone: "active" as const,
          title: `${summaryTitle}（Bot「${bot.name}」生效中）`,
        };
      }
    } else if (activeSession?.projectId) {
      const proj = projects.find((p) => p.id === activeSession.projectId);
      if (proj?.longTermMemoryEnabled) {
        if (activeSession.memoryPaused) {
          return {
            label: "记忆暂停",
            tone: "paused" as const,
            title: `${summaryTitle}（当前会话已暂停）`,
          };
        }
        return {
          label: "记忆中",
          tone: "active" as const,
          title: `${summaryTitle}（项目「${proj.name}」生效中）`,
        };
      }
    }

    return {
      label: `记忆 ${enabledBots + enabledProjects}`,
      tone: "standby" as const,
      title: summaryTitle,
    };
  })();

  const dotClass =
    connMeta.tone === "ok"
      ? "bg-[var(--status-success)] animate-agy-breathe"
      : connMeta.tone === "warn"
        ? "bg-[var(--status-warning)] animate-agy-pulse"
        : connMeta.tone === "err"
          ? "bg-[var(--status-error)]"
          : "bg-[var(--text-muted)]";

  const quotaToneClass =
    minQuotaPct === null
      ? "text-[var(--text-secondary)]"
      : minQuotaPct <= 15
        ? "text-[var(--status-error)]"
        : minQuotaPct <= 40
          ? "text-[var(--status-warning-fg)]"
          : "text-[var(--status-success-fg)]";

  const activeBot = activeSession?.botId
    ? ((ltmConfig?.bots?.length ? ltmConfig.bots : [DEFAULT_MEMORY_BOT_PROFILE]).find(
        (b) => b.id === activeSession.botId,
      ) ?? null)
    : null;

  const tabTitles: Record<MobileTabId, string> = {
    chat: activeBot
      ? activeBot.name
      : activeSession?.title === "New Session"
        ? "新会话"
        : activeSession?.title || "选择或新建会话",
    approvals: "审批中心",
    diff: "代码变更",
    hosts: "主机与设置",
  };

  const agentRunning = activeTab === "chat" && (isRunning || liveStream.active);

  const handleStatusClick = () => {
    if (connectionStatus === "live") {
      if (activeSession && onOpenSessionActions) {
        onOpenSessionActions();
        return;
      }
      const label = activeHost?.name ? `已实时连接 · ${activeHost.name}` : "已实时连接桌面端";
      showToast(label, "success");
      return;
    }
    reconnectSse();
    showToast(`连接状态：${connMeta.label}，正在重新连接…`, "default");
  };

  return (
    <header className="glass-bar hairline-b safe-pt safe-px sticky top-0 z-20 shrink-0">
      <div className="flex h-[54px] items-center justify-between gap-2 px-3">
        {/* Left: Menu Button + Clean Session / Page Title */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleDrawer}
            aria-label="打开项目与会话列表"
            className="porcelain-icon-btn relative inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-[11px] transition hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)] enabled:active:scale-[0.96] lg:hidden"
          >
            <Menu className="h-[18px] w-[18px] stroke-[1.9]" />
            {pendingApprovalCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[var(--accent-brand)] px-1 text-[9.5px] font-bold leading-none text-white ring-2 ring-[var(--bg-canvas)]">
                {pendingApprovalCount > 99 ? "99+" : pendingApprovalCount}
              </span>
            ) : null}
          </button>

          {activeTab === "chat" ? (
            <button
              type="button"
              onClick={handleStatusClick}
              className="flex min-h-[40px] min-w-0 flex-1 flex-col justify-center rounded-[10px] px-1 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)] active:bg-[var(--bg-hover)] enabled:active:scale-[0.96]"
            >
              <div className="truncate text-[14.5px] font-bold leading-tight tracking-[-0.015em] text-[var(--text-primary)]">
                {tabTitles.chat}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-[var(--text-muted)]">
                <span
                  className={`h-[7px] w-[7px] shrink-0 rounded-full ${
                    agentRunning ? "bg-[var(--accent-brand)] animate-agy-pulse" : dotClass
                  }`}
                />
                <span className="shrink-0 whitespace-nowrap font-medium text-[var(--text-secondary)]">
                  {agentRunning ? "执行中" : connMeta.label}
                </span>
                {activeHost?.name ? (
                  <>
                    <span className="shrink-0 opacity-45">·</span>
                    <span className="truncate">{activeHost.name}</span>
                  </>
                ) : null}
                {activeHost?.e2eePublicKey && isE2eeCryptoAvailable() ? (
                  <span
                    title="已启用端到端加密 (ECDH P-256 + AES-256-GCM)"
                    className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--status-success-soft)] px-1 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--status-success-fg)]"
                  >
                    <Lock className="h-2.5 w-2.5" />
                    <span>E2EE</span>
                  </span>
                ) : null}
                {ltmBadge ? (
                  <span
                    title={ltmBadge.title}
                    className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[9.5px] font-semibold ${
                      ltmBadge.tone === "active"
                        ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                        : ltmBadge.tone === "paused"
                          ? "bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
                          : "bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                    }`}
                  >
                    <Brain className="h-2.5 w-2.5" />
                    <span>{ltmBadge.label}</span>
                  </span>
                ) : null}
              </div>
            </button>
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <h1 className="m-0 truncate text-[16px] font-bold leading-tight tracking-[-0.015em] text-[var(--text-primary)]">
                {tabTitles[activeTab]}
              </h1>
              {activeTab === "approvals" && pendingApprovalCount > 0 ? (
                <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-brand)] px-1.5 text-[11px] font-bold leading-none text-white">
                  {pendingApprovalCount > 99 ? "99+" : pendingApprovalCount}
                </span>
              ) : null}
            </div>
          )}
        </div>

        {/* Right: Quota Pill + Theme Toggle + New Session */}
        <div className="flex shrink-0 items-center gap-1.5">
          {onOpenQuota ? (
            <button
              type="button"
              onClick={onOpenQuota}
              aria-label="查看模型额度"
              title="查看模型剩余额度"
              className={`porcelain-icon-btn inline-flex h-10 min-h-[40px] items-center gap-1 rounded-[11px] px-2.5 text-[11.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)] enabled:active:scale-[0.96] ${quotaToneClass}`}
            >
              <Gauge className="h-3.5 w-3.5 shrink-0" />
              <span className="font-mono tabular-nums">
                {minQuotaPct !== null ? `${minQuotaPct}%` : "额度"}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              toggleTheme();
              showToast(theme === "light" ? "已切换至深夜模式" : "已切换至晨雾瓷白", "default");
            }}
            aria-label={theme === "light" ? "切换深夜模式" : "切换晨雾瓷白"}
            className="porcelain-icon-btn inline-flex h-10 w-10 min-h-[40px] min-w-[40px] items-center justify-center rounded-[11px] transition hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)] enabled:active:scale-[0.96]"
          >
            {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenNewSession}
            aria-label="新建会话"
            className="porcelain-icon-btn inline-flex h-10 w-10 min-h-[40px] min-w-[40px] items-center justify-center rounded-[11px] transition hover:text-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)] enabled:active:scale-[0.96]"
          >
            <Plus className="h-[18px] w-[18px] stroke-[2.1]" />
          </button>
        </div>
      </div>
    </header>
  );
}
