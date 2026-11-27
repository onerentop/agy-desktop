import type { HostPingResult, PermissionMode, SessionMode, ThemeMode } from "@agy-desktop/shared";
import {
  Archive,
  ArchiveRestore,
  Bot,
  CheckCircle2,
  FolderGit2,
  FolderOpen,
  Info,
  Keyboard,
  KeyRound,
  LogIn,
  LogOut,
  MessageSquare,
  Palette,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Sliders,
  Terminal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { type SettingsSectionId, useAppStore } from "../../stores/appStore.ts";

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
    id: "models-auth",
    group: "agent",
    labelKey: "tabModelsAuth",
    keywords:
      "antigravity cli agy binary oauth google login api key gemini model reasoning thought 认证 登录 密钥 模型 思考",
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
    id: "system-info",
    group: "system",
    labelKey: "tabSystemInfo",
    keywords: "version host core rust pid sqlite db profile diagnostics 版本 宿主 数据库 路径 诊断",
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
  const isMac = window.agyDesktop.platform === "darwin";
  const mod = isMac ? "⌘" : "Ctrl";

  const open = useAppStore((s) => s.settingsOpen);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const activeSection = useAppStore((s) => s.settingsSection);
  const setSettingsSection = useAppStore((s) => s.setSettingsSection);

  const config = useAppStore((s) => s.config);
  const binaryStatus = useAppStore((s) => s.binaryStatus);
  const authStatus = useAppStore((s) => s.authStatus);
  const models = useAppStore((s) => s.models);
  const allProjects = useAppStore((s) => s.allProjects);

  const updateConfig = useAppStore((s) => s.updateConfig);
  const setTheme = useAppStore((s) => s.setTheme);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const updateProject = useAppStore((s) => s.updateProject);
  const revealProjectInFolder = useAppStore((s) => s.revealProjectInFolder);
  const createSession = useAppStore((s) => s.createSession);
  const showToast = useAppStore((s) => s.showToast);

  const [navQuery, setNavQuery] = useState("");
  const [binaryOverride, setBinaryOverride] = useState(config.agyBinaryOverride);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [oauthUrl, setOauthUrl] = useState<string | null>(authStatus?.pendingAuthUrl ?? null);
  const [oauthCode, setOauthCode] = useState("");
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

  if (!open) return null;

  const selectedModelObj = models.find((m) => m.id === config.defaultModelId) ?? models[0] ?? null;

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

  const handleStartOAuth = async () => {
    setBusy(true);
    try {
      const res = await window.agyDesktop.auth.startOAuthLogin();
      setOauthUrl(res.authUrl);
      await refreshAuthAndBinary();
      showToast(t("authBrowserOpened"), "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitOAuthCode = async () => {
    if (!oauthCode.trim()) return;
    setBusy(true);
    try {
      const res = await window.agyDesktop.auth.submitOAuthCode(oauthCode.trim());
      if (res.ok) {
        setOauthCode("");
        setOauthUrl(null);
        await refreshAuthAndBinary();
        showToast(t("authSignedIn"), "success");
      } else {
        showToast(res.error ?? t("authLoginFailed"), "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveApiKey = async () => {
    if (!apiKeyInput.trim()) return;
    setBusy(true);
    try {
      await window.agyDesktop.auth.saveApiKey(apiKeyInput.trim());
      setApiKeyInput("");
      await refreshAuthAndBinary();
      showToast(t("authKeySaved"), "success");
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
      setOauthUrl(null);
      await refreshAuthAndBinary();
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

  const shortcutGroups = [
    {
      title: t("settingsGroupPreferences"),
      rows: [
        { keys: `${mod}+K / ${mod}+Shift+P`, desc: t("palettePlaceholder") },
        { keys: `${mod}+B`, desc: t("cmdToggleSidebar") },
        { keys: `${mod}+J`, desc: t("cmdToggleWorkPanel") },
        { keys: `${mod}+,`, desc: t("cmdOpenSettings") },
        { keys: `${mod}+[ / ${mod}+]`, desc: `${t("back")} / ${t("forward")}` },
      ],
    },
    {
      title: t("settingsGroupAgent"),
      rows: [
        { keys: `${mod}+N`, desc: t("cmdNewSession") },
        { keys: `${mod}+O`, desc: t("cmdOpenProject") },
        { keys: `${mod}+.`, desc: t("cmdStopRun") },
        { keys: isMac ? "⌥+Enter" : "Alt+Enter", desc: t("steerHint") },
      ],
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("settingsTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={closeSettings}
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
      />

      <div className="relative z-10 flex h-[min(760px,calc(100vh-48px))] w-full max-w-[1040px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]">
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
                          config.theme === mode
                            ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {t(key)}
                      </button>
                    ))}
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
                  label={t("enterToSendLabel")}
                  description={t("enterToSendDesc")}
                  checked={config.enterToSend}
                  onChange={(next) => void updateConfig({ enterToSend: next })}
                />
              </div>
            )}

            {/* SHORTCUTS */}
            {activeSection === "shortcuts" && (
              <div className="flex flex-col gap-5">
                {shortcutGroups.map((group) => (
                  <div
                    key={group.title}
                    className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]"
                  >
                    <div className="border-b border-[var(--border-subtle)] px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      {group.title}
                    </div>
                    <div className="divide-y divide-[var(--border-subtle)]">
                      {group.rows.map((row) => (
                        <div
                          key={row.keys}
                          className="flex items-center justify-between px-4 py-2.5 text-xs"
                        >
                          <span className="text-[var(--text-primary)]">{row.desc}</span>
                          <kbd className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                            {row.keys}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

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
              </div>
            )}

            {/* MODELS & AUTH */}
            {activeSection === "models-auth" && (
              <div className="flex flex-col gap-4">
                {/* CLI Binary */}
                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <Terminal className="h-4 w-4 text-[var(--text-secondary)]" />
                      <span>{t("cliRuntimeTitle")}</span>
                    </div>
                    {binaryStatus?.found ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-success)]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>v{binaryStatus.version ?? "detected"}</span>
                      </span>
                    ) : (
                      <span className="rounded-full bg-[var(--status-warning)]/15 px-2.5 py-0.5 text-[11px] text-[var(--status-warning)]">
                        {t("cliNotFound")}
                      </span>
                    )}
                  </div>
                  {binaryStatus?.path && (
                    <p className="selectable-content mt-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
                      {t("cliResolvedFrom", { source: binaryStatus.source ?? "auto" })}:{" "}
                      {binaryStatus.path}
                    </p>
                  )}
                  {binaryStatus?.warning && (
                    <p className="mt-1.5 text-xs text-[var(--status-warning)]">
                      {binaryStatus.warning}
                    </p>
                  )}
                  <div className="mt-3 flex gap-2">
                    <input
                      type="text"
                      value={binaryOverride}
                      onChange={(e) => setBinaryOverride(e.target.value)}
                      placeholder={t("cliOverridePlaceholder")}
                      className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSaveBinaryPath()}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
                    >
                      {t("saveAndProbe")}
                    </button>
                  </div>
                </section>

                {/* Auth & Model Catalog */}
                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      {t("authModelsTitle")}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRefreshModels()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
                        <span>{t("refreshModelsBtn", { count: models.length })}</span>
                      </button>
                      {authStatus?.authenticated && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleLogout()}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/30 px-2.5 py-1 text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>{t("signOut")}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="selectable-content mt-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                    {t("isolatedProfile")}: {authStatus?.profileDir ?? "default"}
                  </p>

                  {/* Default Model & Thought Level */}
                  {models.length > 0 && (
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                        <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                          {t("defaultModelLabelSetting")}
                        </div>
                        <div className="flex max-h-32 flex-col gap-1 overflow-y-auto">
                          {models.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => void updateConfig({ defaultModelId: m.id })}
                              className={`rounded-md px-2 py-1 text-left text-xs ${
                                (config.defaultModelId ?? models[0]?.id) === m.id
                                  ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              {m.name}
                            </button>
                          ))}
                        </div>
                      </div>

                      {selectedModelObj && selectedModelObj.thoughtLevels.length > 0 && (
                        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                          <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">
                            {t("defaultThoughtLabelSetting")}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedModelObj.thoughtLevels.map((lvl) => (
                              <button
                                key={lvl.value}
                                type="button"
                                onClick={() =>
                                  void updateConfig({ defaultThoughtLevel: lvl.value })
                                }
                                className={`rounded-md border px-2.5 py-1 text-xs ${
                                  config.defaultThoughtLevel === lvl.value
                                    ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                                }`}
                              >
                                {lvl.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Personal Google OAuth */}
                  <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-medium text-[var(--text-primary)]">
                          {t("oauthTitle")}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                          {t("oauthDesc")}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleStartOAuth()}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <span>{authStatus?.hasOAuthToken ? t("reSignIn") : t("signInGoogle")}</span>
                      </button>
                    </div>

                    {oauthUrl && (
                      <div className="mt-3 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {t("oauthPasteHint")}
                        </p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={oauthCode}
                            onChange={(e) => setOauthCode(e.target.value)}
                            placeholder={t("oauthCodePlaceholder")}
                            className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy || !oauthCode.trim()}
                            onClick={() => void handleSubmitOAuthCode()}
                            className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
                          >
                            {t("submitCode")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Gemini API Key */}
                  <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>{t("apiKeyTitle")}</span>
                      {authStatus?.hasApiKey && (
                        <span className="ml-1 rounded bg-[var(--status-success)]/15 px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                          {t("apiKeySavedBadge")}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="password"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder={t("apiKeyPlaceholder")}
                        className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy || !apiKeyInput.trim()}
                        onClick={() => void handleSaveApiKey()}
                        className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-40"
                      >
                        {t("saveKey")}
                      </button>
                    </div>
                  </div>
                </section>
              </div>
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

            {/* SYSTEM INFO */}
            {activeSection === "system-info" && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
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
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
