import { ChevronDown, Menu, Moon, Plus, Sun } from "lucide-react";
import { useMobileStore } from "../stores/mobileStore.ts";
import { getConnectionStatusMeta } from "../utils/format.ts";
import { useThemeStore } from "../utils/theme.ts";
import { showToast } from "./ToastHost.tsx";

export type MobileTabId = "chat" | "approvals" | "diff" | "hosts";

interface TopBarProps {
  activeTab: MobileTabId;
  controlsOpen: boolean;
  onToggleDrawer: () => void;
  onToggleControls: () => void;
  onOpenNewSession: () => void;
}

export function TopBar({
  activeTab,
  controlsOpen,
  onToggleDrawer,
  onToggleControls,
  onOpenNewSession,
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

  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;
  const activeSession = transcriptSession ?? sessions.find((s) => s.id === activeSessionId) ?? null;
  const connMeta = getConnectionStatusMeta(connectionStatus);

  const dotClass =
    connMeta.tone === "ok"
      ? "bg-[var(--status-success)] animate-agy-breathe"
      : connMeta.tone === "warn"
        ? "bg-[var(--status-warning)] animate-agy-pulse"
        : connMeta.tone === "err"
          ? "bg-[var(--status-error)]"
          : "bg-[var(--text-muted)]";

  const tabTitles: Record<MobileTabId, string> = {
    chat: activeSession?.title || "选择或新建会话",
    approvals: "审批中心",
    diff: "代码变更",
    hosts: "主机与设置",
  };

  const agentRunning = activeTab === "chat" && (isRunning || liveStream.active);

  const handleStatusClick = () => {
    if (connectionStatus === "live") {
      const label = activeHost?.name ? `已实时连接 · ${activeHost.name}` : "已实时连接桌面端";
      showToast(label, "success");
      return;
    }
    reconnectSse();
    showToast(`连接状态：${connMeta.label}，正在重新连接…`, "default");
  };

  return (
    <header className="glass-bar hairline-b safe-pt safe-px sticky top-0 z-20 shrink-0">
      <div className="flex h-[56px] items-center justify-between gap-2 px-3.5">
        {/* Left: Porcelain Menu Button + Session / Page Title */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleDrawer}
            aria-label="打开项目与会话列表"
            className="porcelain-icon-btn relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition hover:text-[var(--text-primary)] active:scale-95 lg:hidden"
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
              onClick={onToggleControls}
              disabled={!activeSession}
              aria-expanded={controlsOpen}
              className="group flex min-h-[40px] min-w-0 flex-1 items-center gap-1.5 rounded-[11px] px-1 py-0.5 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-65"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-bold leading-tight tracking-[-0.015em] text-[var(--text-primary)]">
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
                  {activeSession ? (
                    <>
                      <span className="shrink-0 opacity-45">·</span>
                      <span className="min-w-0 truncate uppercase">
                        {activeSession.mode} · {activeSession.permissionMode}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                          controlsOpen
                            ? "rotate-180 text-[var(--accent-brand)]"
                            : "text-[var(--text-muted)]"
                        }`}
                      />
                    </>
                  ) : null}
                </div>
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

        {/* Right: Connection Status (non-chat) + Theme Toggle + New Session */}
        <div className="flex shrink-0 items-center gap-1.5">
          {activeTab !== "chat" ? (
            <button
              type="button"
              onClick={handleStatusClick}
              aria-label={`连接状态：${connMeta.label}`}
              className="porcelain-card inline-flex h-9 items-center gap-1.5 rounded-[11px] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition active:scale-95"
            >
              <span className={`h-2 w-2 rounded-full ${dotClass}`} />
              <span>{connMeta.label}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              toggleTheme();
              showToast(theme === "light" ? "已切换至深夜模式" : "已切换至晨雾瓷白", "default");
            }}
            aria-label={theme === "light" ? "切换至深色主题" : "切换至晨雾瓷白浅色主题"}
            title={theme === "light" ? "切换深夜模式" : "切换晨雾瓷白"}
            className="porcelain-icon-btn inline-flex h-9 w-9 items-center justify-center rounded-[11px] transition hover:text-[var(--accent-brand)] active:scale-95"
          >
            {theme === "light" ? (
              <Moon className="h-[16px] w-[16px] stroke-[1.9]" />
            ) : (
              <Sun className="h-[16px] w-[16px] stroke-[1.9] text-[var(--status-warning)]" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenNewSession}
            aria-label="新建会话"
            className="porcelain-icon-btn inline-flex h-9 w-9 items-center justify-center rounded-[11px] text-[var(--text-primary)] transition hover:text-[var(--accent-brand)] active:scale-95"
          >
            <Plus className="h-[18px] w-[18px] stroke-[2.2]" />
          </button>
        </div>
      </div>
    </header>
  );
}
