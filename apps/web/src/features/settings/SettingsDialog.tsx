import type { HostPingResult } from "@agy-desktop/shared";
import {
  BookOpen,
  Bot,
  Brain,
  FileUp,
  FolderGit2,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  Lock,
  MessageSquare,
  Mic,
  Monitor,
  Palette,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { type SettingsSectionId, useAppStore } from "../../stores/appStore.ts";
import { InstructionsEditorPane } from "../projects/index.ts";
import { AuditBudgetsSection } from "./AuditBudgetsSection.tsx";
import { AuthModelsSection } from "./AuthModelsSection.tsx";
import { BackupSyncSection } from "./BackupSyncSection.tsx";
import { BotChannelsSection } from "./BotChannelsSection.tsx";
import { ComputerUseSection } from "./ComputerUseSection.tsx";
import { ImportSessionsSection } from "./ImportSessionsSection.tsx";
import { LanWebUiSection } from "./LanWebUiSection.tsx";
import { LongTermMemorySection } from "./LongTermMemorySection.tsx";
import { ModesSection } from "./ModesSection.tsx";
import { NetworkProxySection } from "./NetworkProxySection.tsx";
import { RemoteHostsSection } from "./RemoteHostsSection.tsx";
import { SecurityRulesSection } from "./SecurityRulesSection.tsx";
import { ShortcutsSection } from "./ShortcutsSection.tsx";
import { StorageSection } from "./StorageSection.tsx";
import { SubagentsSection } from "./SubagentsSection.tsx";
import { SystemPromptSection } from "./SystemPromptSection.tsx";
import { AppearanceSection } from "./sections/AppearanceSection.tsx";
import { BehaviorSection } from "./sections/BehaviorSection.tsx";
import { ConversationSection } from "./sections/ConversationSection.tsx";
import { ProjectsSection } from "./sections/ProjectsSection.tsx";
import { SystemInfoSection } from "./sections/SystemInfoSection.tsx";
import { VoiceSection } from "./VoiceSection.tsx";

interface NavItemDef {
  id: SettingsSectionId;
  group: "preferences" | "agent" | "workspace" | "system";
  labelKey: string;
  keywords: string;
  icon: typeof Palette;
}

const NAV_ITEMS: NavItemDef[] = [
  {
    id: "appearance",
    group: "preferences",
    labelKey: "tabAppearance",
    keywords:
      "theme dark light system language locale font scale size sidebar badge indicator 主题 语言 字号 缩放 徽章",
    icon: Palette,
  },
  {
    id: "conversation",
    group: "preferences",
    labelKey: "tabConversation",
    keywords: "thinking fold collapse enter send message 思考 折叠 回车 发送",
    icon: MessageSquare,
  },
  {
    id: "voice",
    group: "preferences",
    labelKey: "tabVoice",
    keywords: "voice dictation mic speech stt tts whisper live 语音 听写 麦克风 朗读",
    icon: Mic,
  },
  {
    id: "shortcuts",
    group: "preferences",
    labelKey: "tabShortcuts",
    keywords: "keyboard hotkey keybinding shortcut 快捷键 键盘",
    icon: Keyboard,
  },
  {
    id: "behavior",
    group: "agent",
    labelKey: "tabBehavior",
    keywords: "default mode agent plan goal permission ask auto full-access 默认 模式 权限",
    icon: Sliders,
  },
  {
    id: "security-rules",
    group: "agent",
    labelKey: "tabSecurityRules",
    keywords:
      "permission rules deny ask allow guardrails hooks pretooluse posttooluse stop trust dry run 权限 规则 护栏 钩子 安全 信任 模拟",
    icon: Lock,
  },
  {
    id: "subagents",
    group: "agent",
    labelKey: "tabSubagents",
    keywords:
      "subagent agent task fixer ui designer code reviewer explorer test runner debugger 子智能体 智能体 代理 内置",
    icon: Sparkles,
  },
  {
    id: "modes",
    group: "agent",
    labelKey: "tabModes",
    keywords: "custom modes execution budget turns tokens prompt 自定义 模式 预算 回合",
    icon: Zap,
  },
  {
    id: "long-term-memory",
    group: "agent",
    labelKey: "tabLongTermMemory",
    keywords:
      "long term memory hindsight recall retain reflect mental model bot bank 长期记忆 记忆 助理 反思 召回",
    icon: Brain,
  },
  {
    id: "computer-use",
    group: "agent",
    labelKey: "tabComputerUse",
    keywords:
      "computer use screen capture window safety blacklist grant emergency stop 桌面 控制 截屏 黑名单 紧急停止",
    icon: Monitor,
  },
  {
    id: "instructions",
    group: "agent",
    labelKey: "tabInstructions",
    keywords:
      "instructions agents.md global project rules prompt system prompt preset 指令 规范 全局 项目 提示词 预设",
    icon: BookOpen,
  },
  {
    id: "models-auth",
    group: "agent",
    labelKey: "tabModelsAuth",
    keywords:
      "antigravity cli agy binary oauth google login api key gemini model reasoning thought orchestrator planner executor 认证 登录 密钥 模型 思考 编排 规划 执行",
    icon: Bot,
  },
  {
    id: "projects",
    group: "workspace",
    labelKey: "tabProjects",
    keywords: "project workspace archived restore pin folder explorer 项目 归档 恢复 工作区",
    icon: FolderGit2,
  },
  {
    id: "remote-hosts",
    group: "workspace",
    labelKey: "tabRemoteHosts",
    keywords: "ssh remote host server linux workspace probe 远程 主机 服务器 工作区",
    icon: Server,
  },
  {
    id: "import-sessions",
    group: "workspace",
    labelKey: "tabImportSessions",
    keywords: "import claude codex opencode pi antigravity jsonl history 导入 会话 历史",
    icon: FileUp,
  },
  {
    id: "network-proxy",
    group: "system",
    labelKey: "tabNetworkProxy",
    keywords: "network proxy http https socks5 bypass insecure endpoint 网络 代理 绕过 端点",
    icon: Globe,
  },
  {
    id: "lan-webui",
    group: "system",
    labelKey: "tabLanWebUi",
    keywords: "lan webui remote qr pair mobile token sse 局域网 二维码 配对 手机 远程",
    icon: Wifi,
  },
  {
    id: "backup-sync",
    group: "system",
    labelKey: "tabBackupSync",
    keywords:
      "backup sync vault argon2 aes-gcm s3 r2 minio oss restore export 备份 同步 加密 云 恢复",
    icon: ShieldCheck,
  },
  {
    id: "storage",
    group: "system",
    labelKey: "tabStorage",
    keywords: "storage data directory relocate migrate disk sqlite size 存储 数据 目录 迁移 磁盘",
    icon: HardDrive,
  },
  {
    id: "audit-budgets",
    group: "system",
    labelKey: "tabAuditBudgets",
    keywords:
      "audit security log redact budget concurrency worker background 审计 安全 日志 脱敏 预算 并发",
    icon: Shield,
  },
  {
    id: "bot-channels",
    group: "system",
    labelKey: "tabBotChannels",
    keywords: "bot telegram feishu lark im webhook remote 机器人 飞书 通道 远程",
    icon: Bot,
  },
  {
    id: "system-info",
    group: "system",
    labelKey: "tabSystemInfo",
    keywords:
      "version host core rust pid sqlite db profile diagnostics logs crash dump tray close awake sleep power 版本 宿主 数据库 托盘 休眠 电源 诊断 日志 崩溃",
    icon: Info,
  },
];

export function SettingsDialog() {
  const { t } = useTranslation();

  const open = useAppStore((s) => s.settingsOpen);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const activeSection = useAppStore((s) => s.settingsSection);
  const setSettingsSection = useAppStore((s) => s.setSettingsSection);

  const config = useAppStore((s) => s.config);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);

  const updateConfig = useAppStore((s) => s.updateConfig);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const showToast = useAppStore((s) => s.showToast);

  const [navQuery, setNavQuery] = useState("");
  const [binaryOverride, setBinaryOverride] = useState(config.agyBinaryOverride);
  const [busy, setBusy] = useState(false);
  const [hostPing, setHostPing] = useState<HostPingResult | null>(null);

  const loadDiagnostics = useCallback(async () => {
    const ping = await window.agyDesktop.host.ping().catch(() => null);
    setHostPing(ping);
  }, []);

  useEffect(() => {
    if (!open) return;
    setBinaryOverride(config.agyBinaryOverride);
    void refreshAuthAndBinary();
    void refreshProjectsAndSessions();
    void loadDiagnostics();
  }, [
    open,
    config.agyBinaryOverride,
    refreshAuthAndBinary,
    refreshProjectsAndSessions,
    loadDiagnostics,
  ]);

  const filteredNavItems = useMemo(() => {
    const q = navQuery.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (item) =>
        t(item.labelKey).toLowerCase().includes(q) || item.keywords.toLowerCase().includes(q),
    );
  }, [navQuery, t]);

  useEffect(() => {
    if (!open) return;
    if (
      filteredNavItems.length > 0 &&
      !filteredNavItems.some((item) => item.id === activeSection)
    ) {
      const first = filteredNavItems[0];
      if (first) setSettingsSection(first.id);
    }
  }, [open, filteredNavItems, activeSection, setSettingsSection]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(dialogRef, { active: open, onEscape: closeSettings });

  if (!open) return null;

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProjectId = activeSession?.projectId ?? null;

  const handleSaveBinaryPath = async () => {
    setBusy(true);
    try {
      await updateConfig({ agyBinaryOverride: binaryOverride.trim() });
      await refreshAuthAndBinary();
      showToast(t("binaryUpdated"), "success");
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshModels = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.auth.refreshModels();
      await updateConfig({ cachedModels: res.models });
      showToast(t("modelsLoaded", { count: res.models.length }), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await window.agyDesktop.auth.logout();
      await Promise.all([refreshAuthAndBinary(), refreshAuthProfiles(), refreshQuotaStatus()]);
      showToast(t("authSignedOut"), "info");
    } finally {
      setBusy(false);
    }
  };

  const navGroups: Array<{ key: NavItemDef["group"]; title: string }> = [
    { key: "preferences", title: t("settingsGroupPreferences") },
    { key: "agent", title: t("settingsGroupAgent") },
    { key: "workspace", title: t("settingsGroupWorkspace") },
    { key: "system", title: t("settingsGroupSystem") },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("settingsTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <div
        aria-hidden="true"
        onClick={closeSettings}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />

      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative z-10 flex h-[min(760px,calc(100vh-48px))] w-full max-w-[1040px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)] outline-none"
      >
        {/* Left Navigation Column */}
        <aside className="flex w-[248px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3">
          <div className="mb-3 flex items-center justify-between px-1">
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              {t("settingsTitle")}
            </span>
          </div>

          <div className="mb-3 flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder={t("settingsSearch")}
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />
          </div>

          <nav className="flex-1 overflow-y-auto pr-0.5">
            {navGroups.map((group) => {
              const items = filteredNavItems.filter((item) => item.group === group.key);
              if (items.length === 0) return null;
              return (
                <div key={group.key} className="mb-3">
                  <div className="px-2 py-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                    {group.title}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeSection === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSettingsSection(item.id)}
                          className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            isActive
                              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{t(item.labelKey)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {filteredNavItems.length === 0 && (
              <div className="px-2 py-4 text-center text-xs text-[var(--text-muted)]">
                {t("noResults")}
              </div>
            )}
          </nav>
        </aside>

        {/* Right Detail Panel */}
        <div className="flex min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-6">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {t(NAV_ITEMS.find((n) => n.id === activeSection)?.labelKey ?? "settingsTitle")}
            </h2>
            <button
              type="button"
              onClick={closeSettings}
              aria-label={t("close")}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {/* APPEARANCE */}
            {activeSection === "appearance" && <AppearanceSection />}

            {/* INSTRUCTIONS */}
            {activeSection === "instructions" && (
              <div className="flex flex-col gap-6">
                <SystemPromptSection />
                <div className="border-t border-[var(--border-subtle)] pt-5">
                  <InstructionsEditorPane projectId={activeProjectId} />
                </div>
              </div>
            )}

            {/* CONVERSATION */}
            {activeSection === "conversation" && <ConversationSection />}

            {/* SUBAGENTS */}
            {activeSection === "subagents" && <SubagentsSection />}

            {/* CUSTOM MODES */}
            {activeSection === "modes" && <ModesSection />}

            {/* LONG-TERM MEMORY (HINDSIGHT & BOTS) */}
            {activeSection === "long-term-memory" && <LongTermMemorySection />}

            {/* SHORTCUTS (Interactive Recorder + Conflict Detection + Global Launcher) */}
            {activeSection === "shortcuts" && <ShortcutsSection />}

            {/* BEHAVIOR */}
            {activeSection === "behavior" && <BehaviorSection />}

            {/* MODELS & AUTH */}
            {activeSection === "models-auth" && (
              <AuthModelsSection
                binaryOverride={binaryOverride}
                setBinaryOverride={setBinaryOverride}
                busy={busy}
                onSaveBinaryPath={handleSaveBinaryPath}
                onRefreshModels={handleRefreshModels}
                onLogout={handleLogout}
              />
            )}

            {/* PROJECTS */}
            {activeSection === "projects" && <ProjectsSection />}

            {/* VOICE DICTATION & LIVE VOICE (B9-VOICE-1 / B9-VOICE-2) */}
            {activeSection === "voice" && <VoiceSection />}

            {/* COMPUTER USE SAFETY ENGINE (B9-COMP-1) */}
            {activeSection === "computer-use" && <ComputerUseSection />}

            {/* SSH REMOTE HOSTS (B9-SSH-1) */}
            {activeSection === "remote-hosts" && <RemoteHostsSection />}

            {/* IMPORT EXTERNAL SESSIONS (B5-SESS-5) */}
            {activeSection === "import-sessions" && <ImportSessionsSection />}

            {/* NETWORK PROXY (B8-NET-1) */}
            {activeSection === "network-proxy" && <NetworkProxySection />}

            {/* LAN WEBUI CONTROL PLANE (B9-LAN-1) */}
            {activeSection === "lan-webui" && <LanWebUiSection />}

            {/* ENCRYPTED VAULT & S3 SYNC (B8-SYNC-1) */}
            {activeSection === "backup-sync" && <BackupSyncSection />}

            {/* STORAGE & DATA RELOCATION (B8-DATA-1) */}
            {activeSection === "storage" && <StorageSection />}

            {/* AUDIT LOG & CONCURRENCY BUDGETS (B8-AUDIT-1) */}
            {activeSection === "audit-budgets" && <AuditBudgetsSection />}

            {/* UNIFIED TWO-WAY IM BOT CHANNELS */}
            {activeSection === "bot-channels" && <BotChannelsSection />}

            {/* DECLARATIVE PERMISSION RULES & HOOKS CONSOLE (P0-1) */}
            {activeSection === "security-rules" && <SecurityRulesSection />}

            {/* SYSTEM INFO, DIAGNOSTICS, CLOSE BEHAVIOR & POWER (B5-NAT-2, B5-NAT-5, B8-DIAG-1) */}
            {activeSection === "system-info" && (
              <SystemInfoSection hostPing={hostPing} onRefreshDiagnostics={loadDiagnostics} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
