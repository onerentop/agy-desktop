import {
  type CloseBehavior,
  type HostPingResult,
  isQuietLuxuryPalette,
  type PermissionMode,
  type PrismPalette,
  type SessionMode,
  type ThemeMode,
} from "@agy-desktop/shared";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Bot,
  Brain,
  FileUp,
  FolderCog,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  Lock,
  MessageSquare,
  Mic,
  Monitor,
  Palette,
  Pin,
  PinOff,
  RefreshCw,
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
import { DiagnosticsSection } from "./DiagnosticsSection.tsx";
import { ImportSessionsSection } from "./ImportSessionsSection.tsx";
import { LanWebUiSection } from "./LanWebUiSection.tsx";
import { ModesSection } from "./ModesSection.tsx";
import { NetworkProxySection } from "./NetworkProxySection.tsx";
import { RemoteHostsSection } from "./RemoteHostsSection.tsx";
import { SecurityRulesSection } from "./SecurityRulesSection.tsx";
import { ShortcutsSection } from "./ShortcutsSection.tsx";
import { StorageSection } from "./StorageSection.tsx";
import { SubagentsSection } from "./SubagentsSection.tsx";
import { SystemPromptSection } from "./SystemPromptSection.tsx";
import { VoiceSection } from "./VoiceSection.tsx";

const FONT_SCALE_PRESETS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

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

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <div className="min-w-0">
        <div className="text-xs font-medium text-[var(--text-primary)]">{label}</div>
        {description && (
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{description}</div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform ${
            checked
              ? "translate-x-4 bg-[var(--accent-contrast)]"
              : "translate-x-0 bg-[var(--bg-surface)]"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsDialog() {
  const { t } = useTranslation();

  const open = useAppStore((s) => s.settingsOpen);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const activeSection = useAppStore((s) => s.settingsSection);
  const setSettingsSection = useAppStore((s) => s.setSettingsSection);

  const config = useAppStore((s) => s.config);
  const authStatus = useAppStore((s) => s.authStatus);
  const plugins = useAppStore((s) => s.plugins);
  const allProjects = useAppStore((s) => s.allProjects);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);

  const updateConfig = useAppStore((s) => s.updateConfig);
  const setTheme = useAppStore((s) => s.setTheme);
  const setActivePluginTheme = useAppStore((s) => s.setActivePluginTheme);
  const openProjectEditor = useAppStore((s) => s.openProjectEditor);
  const openInstructionsModal = useAppStore((s) => s.openInstructionsModal);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const updateProject = useAppStore((s) => s.updateProject);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const createSession = useAppStore((s) => s.createSession);
  const setOnboardingOpen = useAppStore((s) => s.setOnboardingOpen);
  const setReleaseNotesOpen = useAppStore((s) => s.setReleaseNotesOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [navQuery, setNavQuery] = useState("");
  const [binaryOverride, setBinaryOverride] = useState(config.agyBinaryOverride);
  const [busy, setBusy] = useState(false);

  const [projectSearch, setProjectSearch] = useState("");
  const [projectSort, setProjectSort] = useState<"recent" | "name">("recent");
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
  const pluginThemes = plugins
    .filter((p) => p.enabled)
    .flatMap((p) =>
      p.manifest.contributes.themes.map((th) => ({
        key: `${p.manifest.id}:${th.id}`,
        name: th.name,
        pluginName: p.manifest.name,
      })),
    );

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

  const visibleProjects = [...allProjects]
    .filter((p) => {
      const q = projectSearch.trim().toLowerCase();
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.rootPath.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (projectSort === "name") return a.name.localeCompare(b.name);
      return b.updatedAt - a.updatedAt;
    });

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
            {activeSection === "appearance" && (
              <div className="flex flex-col gap-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                    {t("themeLabel")}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["dark", "themeDark"],
                        ["light", "themeLight"],
                        ["system", "themeSystem"],
                      ] as Array<[ThemeMode, string]>
                    ).map(([mode, key]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => void setTheme(mode)}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          (
                            config.prismPalette === "default" ||
                              isQuietLuxuryPalette(config.prismPalette)
                          ) && config.theme === mode
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {t(key)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quiet Luxury Minimalist Dual-Mode Palettes (Synced with Mobile) */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                    <Palette className="h-3.5 w-3.5 text-[var(--prism-1)]" />
                    <span>{t("quietLuxurySuiteTitle")}</span>
                  </div>
                  <p className="mb-3 text-[11px] text-[var(--text-muted)]">
                    {t("quietLuxurySuiteDesc")}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: "porcelain-air",
                          labelKey: "palettePorcelainAir",
                          subKey: "palettePorcelainAirSub",
                          swatch: "var(--prism-swatch-porcelain-air)",
                        },
                        {
                          id: "linen-ecru",
                          labelKey: "paletteLinenEcru",
                          subKey: "paletteLinenEcruSub",
                          swatch: "var(--prism-swatch-linen-ecru)",
                        },
                        {
                          id: "celadon-sage",
                          labelKey: "paletteCeladonSage",
                          subKey: "paletteCeladonSageSub",
                          swatch: "var(--prism-swatch-celadon-sage)",
                        },
                        {
                          id: "titanium-slate",
                          labelKey: "paletteTitaniumSlate",
                          subKey: "paletteTitaniumSlateSub",
                          swatch: "var(--prism-swatch-titanium-slate)",
                        },
                      ] as Array<{
                        id: PrismPalette;
                        labelKey: string;
                        subKey: string;
                        swatch: string;
                      }>
                    ).map((preset) => {
                      const active = config.prismPalette === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            void updateConfig({
                              prismPalette: active ? "default" : preset.id,
                              activePluginThemeId: null,
                            });
                          }}
                          className={`prism-spring-btn flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          <span
                            className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-strong)] shadow-xs"
                            style={{ background: preset.swatch }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">
                              {t(preset.labelKey)}
                            </span>
                            <span className="block truncate text-[10px] text-[var(--text-muted)]">
                              {t(preset.subKey)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Obsidian Prism Optical UI Suite */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                    <Sparkles className="h-3.5 w-3.5 text-[var(--prism-1)]" />
                    <span>{t("prismSuiteTitle")}</span>
                  </div>
                  <p className="mb-3 text-[11px] text-[var(--text-muted)]">{t("prismSuiteDesc")}</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(
                      [
                        {
                          id: "default",
                          labelKey: "prismPaletteDefault",
                          toneKey: "prismToneNeutral",
                          swatch: "var(--prism-swatch-default)",
                          mode: null,
                        },
                        {
                          id: "deep-obsidian",
                          labelKey: "prismPaletteDeepObsidian",
                          toneKey: "prismToneDark",
                          swatch: "var(--prism-swatch-deep-obsidian)",
                          mode: "dark",
                        },
                        {
                          id: "warm-charcoal",
                          labelKey: "prismPaletteWarmCharcoal",
                          toneKey: "prismToneDark",
                          swatch: "var(--prism-swatch-warm-charcoal)",
                          mode: "dark",
                        },
                        {
                          id: "light-crystal",
                          labelKey: "prismPaletteLightCrystal",
                          toneKey: "prismToneLight",
                          swatch: "var(--prism-swatch-light-crystal)",
                          mode: "light",
                        },
                        {
                          id: "warm-alabaster",
                          labelKey: "prismPaletteWarmAlabaster",
                          toneKey: "prismToneLight",
                          swatch: "var(--prism-swatch-warm-alabaster)",
                          mode: "light",
                        },
                      ] as Array<{
                        id: PrismPalette;
                        labelKey: string;
                        toneKey: string;
                        swatch: string;
                        mode: "dark" | "light" | null;
                      }>
                    ).map((preset) => {
                      const active = config.prismPalette === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            if (preset.id === "default") {
                              void updateConfig({
                                prismPalette: "default",
                                prismEffects: false,
                                prismContextVial: false,
                                prismMascot: false,
                              });
                              return;
                            }
                            const enteringPrism = config.prismPalette === "default";
                            void updateConfig({
                              prismPalette: preset.id,
                              activePluginThemeId: null,
                              ...(preset.mode ? { theme: preset.mode } : {}),
                              ...(enteringPrism
                                ? {
                                    prismEffects: true,
                                    prismContextVial: true,
                                    prismMascot: true,
                                  }
                                : {}),
                            });
                          }}
                          className={`prism-spring-btn flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          <span
                            className="h-4 w-4 shrink-0 rounded-full border border-[var(--border-strong)] shadow-xs"
                            style={{ background: preset.swatch }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">
                              {t(preset.labelKey)}
                            </span>
                            <span className="block text-[10px] text-[var(--text-muted)]">
                              {t(preset.toneKey)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex flex-col gap-2">
                    <ToggleRow
                      label={t("prismEffectsLabel")}
                      description={t("prismEffectsDesc")}
                      checked={config.prismEffects}
                      onChange={(next) => void updateConfig({ prismEffects: next })}
                    />
                    <ToggleRow
                      label={t("prismContextVialLabel")}
                      description={t("prismContextVialDesc")}
                      checked={config.prismContextVial}
                      onChange={(next) => void updateConfig({ prismContextVial: next })}
                    />
                    <ToggleRow
                      label={t("prismMascotLabel")}
                      description={t("prismMascotDesc")}
                      checked={config.prismMascot}
                      onChange={(next) => void updateConfig({ prismMascot: next })}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                    {t("languageLabel")}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["zh-CN", "简体中文"],
                        ["en-US", "English"],
                      ] as const
                    ).map(([loc, label]) => (
                      <button
                        key={loc}
                        type="button"
                        onClick={() => void updateConfig({ locale: loc })}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          config.locale === loc
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="flex items-center justify-between text-xs font-medium text-[var(--text-primary)]">
                    <span>{t("fontScaleLabel")}</span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {Math.round(config.fontScale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.8}
                    max={1.5}
                    step={0.05}
                    value={config.fontScale}
                    onChange={(e) => void updateConfig({ fontScale: Number(e.target.value) })}
                    className="mt-3 w-full accent-[var(--accent-neutral)]"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {FONT_SCALE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => void updateConfig({ fontScale: preset })}
                        className={`rounded-md border px-2 py-1 font-mono text-[11px] ${
                          Math.abs(config.fontScale - preset) < 0.01
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {Math.round(preset * 100)}%
                      </button>
                    ))}
                  </div>
                </div>

                <ToggleRow
                  label={t("sidebarIndicatorsLabel")}
                  description={t("sidebarIndicatorsDesc")}
                  checked={config.sidebarRunningIndicators}
                  onChange={(next) => void updateConfig({ sidebarRunningIndicators: next })}
                />

                <ToggleRow
                  label={t("enableRadialMenuLabel")}
                  description={t("enableRadialMenuDesc")}
                  checked={config.enableRadialMenu}
                  onChange={(next) => void updateConfig({ enableRadialMenu: next })}
                />

                {pluginThemes.length > 0 && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                    <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                      {t("pluginThemeSection")}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void setActivePluginTheme(null)}
                        className={`rounded-lg border px-3 py-1.5 text-xs ${
                          !config.activePluginThemeId
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {t("pluginThemeDefault")}
                      </button>
                      {pluginThemes.map((th) => (
                        <button
                          key={th.key}
                          type="button"
                          onClick={() => void setActivePluginTheme(th.key)}
                          className={`rounded-lg border px-3 py-1.5 text-xs ${
                            config.activePluginThemeId === th.key
                              ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {th.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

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
            {activeSection === "conversation" && (
              <div className="flex flex-col gap-3">
                <ToggleRow
                  label={t("showThinkingLabel")}
                  description={t("showThinkingDesc")}
                  checked={config.showThinking}
                  onChange={(next) => void updateConfig({ showThinking: next })}
                />
                <ToggleRow
                  label={t("autoCollapseThinkingLabel")}
                  description={t("autoCollapseThinkingDesc")}
                  checked={config.autoCollapseThinking}
                  disabled={!config.showThinking}
                  onChange={(next) => void updateConfig({ autoCollapseThinking: next })}
                />
                <ToggleRow
                  label={t("autoTranslateThinkingLabel")}
                  description={t("autoTranslateThinkingDesc")}
                  checked={config.autoTranslateThinking !== false}
                  disabled={!config.showThinking}
                  onChange={(next) => void updateConfig({ autoTranslateThinking: next })}
                />
                <ToggleRow
                  label={t("enterToSendLabel")}
                  description={t("enterToSendDesc")}
                  checked={config.enterToSend}
                  onChange={(next) => void updateConfig({ enterToSend: next })}
                />
                <ToggleRow
                  label={t("showFollowUpLabel")}
                  description={t("showFollowUpDesc")}
                  checked={config.showFollowUpSuggestions}
                  onChange={(next) => void updateConfig({ showFollowUpSuggestions: next })}
                />
              </div>
            )}

            {/* SUBAGENTS */}
            {activeSection === "subagents" && <SubagentsSection />}

            {/* CUSTOM MODES */}
            {activeSection === "modes" && <ModesSection />}

            {/* SHORTCUTS (Interactive Recorder + Conflict Detection + Global Launcher) */}
            {activeSection === "shortcuts" && <ShortcutsSection />}

            {/* BEHAVIOR */}
            {activeSection === "behavior" && (
              <div className="flex flex-col gap-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                    {t("defaultSessionModeLabel")}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["agent", "modeAgent", "modeAgentDesc"],
                        ["plan", "modePlan", "modePlanDesc"],
                        ["goal", "modeGoal", "modeGoalDesc"],
                      ] as Array<[SessionMode, string, string]>
                    ).map(([mode, titleKey, descKey]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => void updateConfig({ defaultSessionMode: mode })}
                        className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                          config.defaultSessionMode === mode
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <span className="text-xs font-medium text-[var(--text-primary)]">
                          {t(titleKey)}
                        </span>
                        <span className="mt-1 text-[11px] text-[var(--text-secondary)]">
                          {t(descKey)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                    {t("defaultPermissionModeLabel")}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ["ask", "permAsk"],
                        ["accept-edits", "permAcceptEdits"],
                        ["auto", "permAuto"],
                        ["full-access", "permFullAccess"],
                      ] as Array<[PermissionMode, string]>
                    ).map(([perm, labelKey]) => (
                      <button
                        key={perm}
                        type="button"
                        onClick={() => void updateConfig({ defaultPermissionMode: perm })}
                        className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                          config.defaultPermissionMode === perm
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {t(labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      {t("showScheduledNavLabel")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {t("showScheduledNavDesc")}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(config.showScheduledNav)}
                    aria-label={t("showScheduledNavLabel")}
                    onClick={() =>
                      void updateConfig({ showScheduledNav: !config.showScheduledNav })
                    }
                    className={`h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${
                      config.showScheduledNav
                        ? "bg-[var(--status-success)]"
                        : "bg-[var(--border-strong)]"
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-[var(--overlay-fg)] transition-transform ${
                        config.showScheduledNav ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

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
            {activeSection === "projects" && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5">
                    <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={projectSearch}
                      onChange={(e) => setProjectSearch(e.target.value)}
                      placeholder={t("projectsSearchPlaceholder")}
                      className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                    />
                  </div>
                  <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setProjectSort("recent")}
                      className={`rounded-md px-2.5 py-1 ${
                        projectSort === "recent"
                          ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {t("sortRecent")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setProjectSort("name")}
                      className={`rounded-md px-2.5 py-1 ${
                        projectSort === "name"
                          ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {t("sortName")}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      openProjectEditor({ mode: "create" });
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>{t("createProjectGroup")}</span>
                  </button>
                </div>

                {visibleProjects.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs text-[var(--text-muted)]">
                    {t("projectsEmpty")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {visibleProjects.map((proj) => (
                      <div
                        key={proj.id}
                        className={`flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3 ${
                          proj.archived ? "opacity-75" : ""
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {proj.name}
                            </span>
                            {proj.archived && (
                              <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                {t("archivedTag")}
                              </span>
                            )}
                          </div>
                          <div className="selectable-content mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                            {proj.rootPath}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {proj.archived ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateProject({ id: proj.id, archived: false });
                                showToast(t("projectRestored"), "success");
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                            >
                              <ArchiveRestore className="h-3.5 w-3.5" />
                              <span>{t("restore")}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                closeSettings();
                                await createSession(proj.id, { reuseEmpty: true });
                              }}
                              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              {t("openProjectBtn")}
                            </button>
                          )}
                          <button
                            type="button"
                            title={t("editProject")}
                            onClick={() => {
                              closeSettings();
                              openProjectEditor({ mode: "edit", projectId: proj.id });
                            }}
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <FolderCog className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={t("projectInstructionsMenu")}
                            onClick={() => {
                              closeSettings();
                              openInstructionsModal(proj.id);
                            }}
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={t("projectMemoryMenu")}
                            onClick={() => {
                              closeSettings();
                              openMemoryModal(proj.id);
                            }}
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <Brain className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={t("openInExplorer")}
                            onClick={() => void revealProjectInFolder(proj.rootPath)}
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={proj.pinned ? t("unpin") : t("pin")}
                            onClick={() =>
                              void updateProject({ id: proj.id, pinned: !proj.pinned })
                            }
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            {proj.pinned ? (
                              <PinOff className="h-3.5 w-3.5" />
                            ) : (
                              <Pin className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {!proj.archived && (
                            <button
                              type="button"
                              title={t("archive")}
                              onClick={async () => {
                                await updateProject({ id: proj.id, archived: true });
                                showToast(t("projectArchived"), "info");
                              }}
                              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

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
              <div className="flex flex-col gap-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {t("closeBehaviorLabel")}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {t("closeBehaviorDesc")}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        ["ask", t("closeBehaviorAsk")],
                        ["tray", t("closeBehaviorTray")],
                        ["daemon", "无窗后台守护"],
                        ["quit", t("closeBehaviorQuit")],
                      ] as Array<[CloseBehavior, string]>
                    ).map(([behavior, labelText]) => (
                      <button
                        key={behavior}
                        type="button"
                        onClick={() => void updateConfig({ closeBehavior: behavior })}
                        className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                          config.closeBehavior === behavior
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {labelText}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-secondary)]">
                    <span>
                      无窗后台守护会销毁主窗口与预览视图释放内存，保持 Relay / 局域网 / IM
                      机器人与定时任务 24/7 运行。
                    </span>
                    <button
                      type="button"
                      onClick={() => void window.agyDesktop.daemon.enterDaemonMode()}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      立即转入后台守护
                    </button>
                  </div>
                </div>

                <DaemonAutostartCard />

                <ToggleRow
                  label={t("keepAwakeLabel")}
                  description={t("keepAwakeDesc")}
                  checked={config.keepAwake}
                  onChange={(next) => void updateConfig({ keepAwake: next })}
                />

                <ToggleRow
                  label={t("preventScreenSleepLabel")}
                  description={t("preventScreenSleepDesc")}
                  checked={config.preventScreenSleep}
                  onChange={(next) => void updateConfig({ preventScreenSleep: next })}
                />

                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      {t("onboardingReopenBtn")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {t("onboardingReopenDesc")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      setOnboardingOpen(true);
                    }}
                    className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {t("onboardingReopenBtn")}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      {t("releaseNotesTitle")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {t("releaseNotesSubtitle")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      setReleaseNotesOpen(true);
                    }}
                    className="shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {t("releaseNotesOpenBtn")}
                  </button>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div className="text-xs font-medium text-[var(--text-secondary)]">
                    {t("systemInfoTitle")}
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadDiagnostics()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{t("refresh")}</span>
                  </button>
                </div>

                <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] text-xs">
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-[var(--text-secondary)]">{t("systemAppVersion")}</span>
                    <span className="font-mono text-[var(--text-primary)]">
                      v{hostPing?.version ?? "0.1.0"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-[var(--text-secondary)]">{t("systemHostStatus")}</span>
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        hostPing?.ok ? "text-[var(--status-success)]" : "text-[var(--status-error)]"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          hostPing?.ok ? "bg-[var(--status-success)]" : "bg-[var(--status-error)]"
                        }`}
                      />
                      {hostPing?.ok ? t("systemOnline") : t("systemOffline")}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-[var(--text-secondary)]">{t("systemHostPid")}</span>
                    <span className="font-mono text-[var(--text-primary)]">
                      {hostPing?.pid ?? "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-[var(--text-secondary)]">
                      {t("systemProtocolVersion")}
                    </span>
                    <span className="font-mono text-[var(--text-primary)]">
                      v{hostPing?.protocolVersion ?? 1}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 px-4 py-3">
                    <span className="text-[var(--text-secondary)]">{t("systemDbPath")}</span>
                    <span className="selectable-content break-all font-mono text-[11px] text-[var(--text-primary)]">
                      {hostPing?.dbPath ?? "—"}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 px-4 py-3">
                    <span className="text-[var(--text-secondary)]">{t("systemProfilePath")}</span>
                    <span className="selectable-content break-all font-mono text-[11px] text-[var(--text-primary)]">
                      {authStatus?.profileDir ?? "—"}
                    </span>
                  </div>
                </div>

                {/* Categorized Runtime Logs, Crash Dumps & Diagnostics Bundle (B8-DIAG-1) */}
                <DiagnosticsSection />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function DaemonAutostartCard() {
  const showToast = useAppStore((s) => s.showToast);
  const [status, setStatus] = useState<import("@agy-desktop/shared").AutostartStatus | null>(null);
  const [daemonStatus, setDaemonStatus] = useState<
    import("@agy-desktop/shared").DaemonStatus | null
  >(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      window.agyDesktop.daemon.getAutostart().catch(() => null),
      window.agyDesktop.daemon.getStatus().catch(() => null),
    ]).then(([autoRes, daemonRes]) => {
      if (!active) return;
      if (autoRes) setStatus(autoRes);
      if (daemonRes) setDaemonStatus(daemonRes);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleUpdate = async (patch: { enabled: boolean; headless?: boolean }) => {
    setBusy(true);
    try {
      const next = await window.agyDesktop.daemon.setAutostart(patch);
      setStatus(next);
      showToast(next.enabled ? "已开启开机自启" : "已关闭开机自启", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-[var(--text-primary)]">
            开机自启与静默守护 (--headless)
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {status?.reason ||
              "登录系统后自动在后台启动 AGY Desktop 守护进程，电脑重启后手机远程与 IM 机器人自动恢复在线。"}
          </div>
        </div>
        <button
          type="button"
          disabled={busy || !status?.supported}
          onClick={() =>
            void handleUpdate({
              enabled: !(status?.enabled ?? false),
              headless: status?.headless ?? true,
            })
          }
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
            status?.enabled
              ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
          }`}
        >
          {status?.enabled ? "已开启" : "开启自启"}
        </button>
      </div>
      {status?.supported && (
        <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={status.headless}
            disabled={busy}
            onChange={(e) =>
              void handleUpdate({
                enabled: status.enabled,
                headless: e.target.checked,
              })
            }
            className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
          />
          <span>以无窗低内存守护模式启动（不弹出主窗口，需要时从托盘唤醒）</span>
        </label>
      )}
      {status?.unitPath && status.enabled && (
        <div className="mt-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
          systemd unit: {status.unitPath}
        </div>
      )}
      {daemonStatus && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-secondary)]">
          <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono">
            运行时长 {Math.floor(daemonStatus.uptimeSec / 60)}m {daemonStatus.uptimeSec % 60}s
          </span>
          <span
            className={`rounded px-2 py-0.5 ${
              daemonStatus.relayConnected
                ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
            }`}
          >
            Relay: {daemonStatus.relayConnected ? "在线" : "未连"}
          </span>
          <span
            className={`rounded px-2 py-0.5 ${
              daemonStatus.lanRunning
                ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
            }`}
          >
            LAN: {daemonStatus.lanRunning ? "运行中" : "未启动"}
          </span>
          <span className="rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono">
            活跃会话 {daemonStatus.activeSessions}
          </span>
        </div>
      )}
    </div>
  );
}
