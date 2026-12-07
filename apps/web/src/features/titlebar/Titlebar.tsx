import { DEFAULT_MEMORY_BOT_PROFILE } from "@agy-desktop/shared";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ClipboardCopy,
  Download,
  FileCode,
  FileText,
  GitBranch,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  Loader2,
  OctagonAlert,
  PanelLeft,
  PanelRight,
  Radio,
  Search,
  Server,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatKeybindingDisplay, resolveKeybinding } from "../../lib/keybindings.ts";
import { useAppStore } from "../../stores/appStore.ts";
import { NotificationCenter } from "../native/index.ts";
import { OpenInAppMenu } from "../projects/index.ts";
import { QuotaPopover } from "../quota/index.ts";
import { FleetStatusPill } from "./FleetStatusPill.tsx";

export function Titlebar() {
  const { t } = useTranslation();
  const platform = window.agyDesktop.platform;
  const isMac = platform === "darwin";
  const config = useAppStore((s) => s.config);
  const searchShortcut = formatKeybindingDisplay(
    resolveKeybinding("commandPalette", config.keybindings, platform),
    platform,
  );
  const sidebarShortcut = formatKeybindingDisplay(
    resolveKeybinding("toggleSidebar", config.keybindings, platform),
    platform,
  );
  const panelShortcut = formatKeybindingDisplay(
    resolveKeybinding("toggleWorkPanel", config.keybindings, platform),
    platform,
  );
  const backShortcut = formatKeybindingDisplay(
    resolveKeybinding("navBack", config.keybindings, platform),
    platform,
  );
  const fwdShortcut = formatKeybindingDisplay(
    resolveKeybinding("navForward", config.keybindings, platform),
    platform,
  );

  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const reviewStatus = useAppStore((s) => s.reviewStatus);
  const navIndex = useAppStore((s) => s.navIndex);
  const navHistory = useAppStore((s) => s.navHistory);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const workPanelOpen = useAppStore((s) => s.workPanelOpen);
  const mainView = useAppStore((s) => s.mainView);
  const terminalOpen = useAppStore((s) => s.terminalOpen);
  const remoteHosts = useAppStore((s) => s.remoteHosts);
  const computerPolicy = useAppStore((s) => s.computerPolicy);
  const liveVoiceOpen = useAppStore((s) => s.liveVoiceOpen);

  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const navigateBack = useAppStore((s) => s.navigateBack);
  const navigateForward = useAppStore((s) => s.navigateForward);
  const setWorkPanelOpen = useAppStore((s) => s.setWorkPanelOpen);
  const toggleTerminalOpen = useAppStore((s) => s.toggleTerminalOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setLiveVoiceOpen = useAppStore((s) => s.setLiveVoiceOpen);
  const openSettings = useAppStore((s) => s.openSettings);
  const refreshComputerPolicy = useAppStore((s) => s.refreshComputerPolicy);
  const updateSession = useAppStore((s) => s.updateSession);
  const exportSession = useAppStore((s) => s.exportSession);
  const copySessionRef = useAppStore((s) => s.copySessionRef);
  const copySessionContext = useAppStore((s) => s.copySessionContext);
  const showToast = useAppStore((s) => s.showToast);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeBot = activeSession?.botId
    ? ((config.longTermMemory?.bots?.length
        ? config.longTermMemory.bots
        : [DEFAULT_MEMORY_BOT_PROFILE]
      ).find((b) => b.id === activeSession.botId) ?? null)
    : null;
  const displaySessionTitle = activeBot
    ? activeBot.name
    : activeSession?.title === "New Session"
      ? t("newSession")
      : (activeSession?.title ?? "");
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;
  const activeRemoteHost = activeProject?.remoteHostId
    ? (remoteHosts.find((h) => h.id === activeProject.remoteHostId) ?? null)
    : null;
  const activeGrant = computerPolicy?.activeGrant ?? null;
  const remainingComputerSteps = activeGrant
    ? Math.max(0, activeGrant.maxSteps - activeGrant.stepsUsed)
    : 0;
  const effectiveWorkspacePath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [distillingSkill, setDistillingSkill] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const exportMenuTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      if ((ev.target as HTMLElement | null)?.closest("[data-export-menu]")) return;
      setExportMenuOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setExportMenuOpen(false);
        exportMenuTriggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [exportMenuOpen]);

  useEffect(() => {
    if (activeSessionId !== undefined) {
      setEditingTitle(false);
    }
  }, [activeSessionId]);

  useEffect(() => {
    if (editingTitle) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingTitle]);

  const startEditingTitle = () => {
    if (!activeSession) return;
    setTitleDraft(activeSession.title);
    setEditingTitle(true);
  };

  const commitTitle = async () => {
    if (!activeSession) {
      setEditingTitle(false);
      return;
    }
    const trimmed = titleDraft.trim().slice(0, 80);
    setEditingTitle(false);
    if (!trimmed || trimmed === activeSession.title) return;
    await updateSession({ id: activeSession.id, title: trimmed });
    showToast(t("sessionRenamed"), "success");
  };

  const handleDistillSkill = async () => {
    if (!activeSession || distillingSkill) return;
    setExportMenuOpen(false);
    setDistillingSkill(true);
    try {
      const res = await window.agyDesktop.skills.distillFromSession({
        sessionId: activeSession.id,
        bindToBot: true,
      });
      if (res.ok && res.skillName) {
        showToast(
          `Skill "${res.skillName}" 已沉淀至全局 Skills${res.boundBotId ? " 并已绑定到当前 Bot" : ""}`,
          "success",
        );
      } else {
        showToast(res.error || "沉淀 Skill 失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDistillingSkill(false);
    }
  };

  return (
    <header
      className={`prism-titlebar titlebar-drag flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 ${
        isMac ? "pl-[80px]" : "pr-[144px]"
      }`}
    >
      <div className="titlebar-no-drag flex min-w-0 items-center gap-1">
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={
              sidebarShortcut ? `${t("toggleSidebar")} (${sidebarShortcut})` : t("toggleSidebar")
            }
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={navigateBack}
          disabled={navIndex <= 0}
          title={backShortcut ? `${t("back")} (${backShortcut})` : t("back")}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--text-secondary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={navigateForward}
          disabled={navIndex >= navHistory.length - 1}
          title={fwdShortcut ? `${t("forward")} (${fwdShortcut})` : t("forward")}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--text-secondary)]"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>

        <div className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

        {/* Project breadcrumb / Inline editable session title */}
        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
          {activeSession ? (
            <>
              {activeProject && (
                <>
                  <span
                    title={activeProject.remotePath || activeProject.rootPath}
                    className="max-w-[160px] shrink-0 truncate text-[var(--text-secondary)]"
                  >
                    {activeProject.name}
                  </span>
                  {activeRemoteHost && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--status-running)]/12 px-2 py-0.5 text-[10px] font-medium text-[var(--status-running)]">
                      <Server className="h-2.5 w-2.5" />
                      <span>
                        {t("sshBadgePrefix")} · {activeRemoteHost.name}
                      </span>
                    </span>
                  )}
                  <span className="shrink-0 select-none text-[var(--text-muted)]/60">/</span>
                </>
              )}

              {editingTitle ? (
                <input
                  ref={inputRef}
                  type="text"
                  value={titleDraft}
                  maxLength={80}
                  aria-label={t("rename")}
                  autoComplete="off"
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void commitTitle()}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void commitTitle();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditingTitle(false);
                    }
                  }}
                  className="w-60 min-w-[120px] rounded-lg bg-[var(--bg-canvas)] px-2 py-0.5 text-[12.5px] font-medium text-[var(--text-primary)] outline-none ring-1 ring-[var(--border-strong)]"
                />
              ) : activeBot ? (
                <span className="inline-flex min-w-0 items-center gap-1.5 px-1.5 py-0.5 font-medium text-[var(--text-primary)]">
                  <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
                  <span className="truncate">{displaySessionTitle}</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={startEditingTitle}
                  title={t("rename")}
                  className="truncate rounded-lg px-1.5 py-0.5 text-left font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  {displaySessionTitle}
                </button>
              )}
            </>
          ) : (
            <span className="truncate font-medium text-[var(--text-primary)]">{t("appName")}</span>
          )}
        </div>

        {(reviewStatus?.isGitRepo && reviewStatus.branch) || effectiveWorkspacePath ? (
          <div className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />
        ) : null}

        {reviewStatus?.isGitRepo && reviewStatus.branch && (
          <button
            type="button"
            onClick={() => {
              useAppStore.setState({ mainView: "chat" });
              setWorkPanelOpen(true, "review");
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <GitBranch className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
            <span className="max-w-[120px] truncate">{reviewStatus.branch}</span>
            {reviewStatus.dirtyCount > 0 && (
              <span className="rounded-full bg-[var(--status-running)]/12 px-1.5 py-0 font-mono text-[10px] leading-4 text-[var(--status-running)]">
                *{reviewStatus.dirtyCount}
              </span>
            )}
          </button>
        )}

        {effectiveWorkspacePath && <OpenInAppMenu workspacePath={effectiveWorkspacePath} compact />}
      </div>

      <div className="titlebar-no-drag flex shrink-0 items-center gap-1">
        <QuotaPopover />
        {activeGrant && (
          <div className="inline-flex h-7 items-center overflow-hidden rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 text-[11px]">
            <button
              type="button"
              onClick={() => openSettings("computer-use")}
              className="h-full px-2 font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10"
            >
              {t("computerIndicatorLabel", { remaining: remainingComputerSteps })}
            </button>
            <button
              type="button"
              title={t("computerEmergencyStopBtn")}
              onClick={async () => {
                try {
                  await window.agyDesktop.computer.emergencyStop();
                  await refreshComputerPolicy();
                  showToast(t("computerEmergencyStoppedToast"), "info");
                } catch (err) {
                  showToast(err instanceof Error ? err.message : String(err), "error");
                }
              }}
              className="inline-flex h-full items-center gap-1 bg-[var(--status-error)] px-2 font-semibold text-[var(--status-contrast)] transition-opacity hover:opacity-90"
            >
              <OctagonAlert className="h-3 w-3" />
              <span>{t("computerEmergencyStopBtn")}</span>
            </button>
          </div>
        )}

        {config.voice?.enabled && (
          <button
            type="button"
            onClick={() => setLiveVoiceOpen(!liveVoiceOpen)}
            title={t("liveVoiceBtnTooltip")}
            aria-label={t("liveVoiceBtnTooltip")}
            className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-medium transition-colors ${
              liveVoiceOpen
                ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Radio className={`h-3.5 w-3.5 ${liveVoiceOpen ? "animate-pulse" : ""}`} />
            <span className="hidden md:inline">{t("liveVoiceTitle")}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex h-7 items-center gap-1.5 rounded-lg bg-[var(--bg-hover)]/45 px-2.5 text-[11.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span>{t("search")}</span>
          {searchShortcut && (
            <kbd className="rounded-md bg-[var(--bg-canvas)]/80 px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)]">
              {searchShortcut}
            </kbd>
          )}
        </button>

        <div className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

        {activeSession && (
          <div className="relative" data-export-menu>
            <button
              ref={exportMenuTriggerRef}
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              title={t("exportMarkdown")}
              aria-label={t("exportMarkdown")}
              aria-expanded={exportMenuOpen}
              aria-haspopup="menu"
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                exportMenuOpen
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute top-full right-0 z-50 mt-1.5 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void copySessionRef(activeSession.id);
                  }}
                  title={t("copySessionRefTooltip")}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <Link2 className="h-3.5 w-3.5 text-[var(--status-approval)]" />
                  <span>{t("copySessionRef")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void copySessionContext(activeSession.id);
                  }}
                  title={t("copySessionContextTooltip")}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <ClipboardCopy className="h-3.5 w-3.5 text-[var(--status-success)]" />
                  <span>{t("copySessionContext")}</span>
                </button>
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void exportSession(activeSession.id, "markdown");
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <FileText className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>{t("exportMarkdown")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void exportSession(activeSession.id, "json");
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <FileCode className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>{t("exportJson")}</span>
                </button>
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void exportSession(activeSession.id, "pdf");
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <FileText className="h-3.5 w-3.5 text-[var(--status-error)]" />
                  <span>{t("exportPdf")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    void exportSession(activeSession.id, "png");
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-[var(--prism-2)]" />
                  <span>{t("exportPng")}</span>
                </button>
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={distillingSkill}
                  onClick={() => void handleDistillSkill()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  {distillingSkill ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--status-accent)]" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                  )}
                  <span>{distillingSkill ? "正在沉淀 Skill…" : "沉淀为 Skill (SKILL.md)"}</span>
                </button>
              </div>
            )}
          </div>
        )}

        <FleetStatusPill />

        <button
          type="button"
          onClick={() =>
            useAppStore.setState({
              mainView: mainView === "multipane" ? "chat" : "multipane",
            })
          }
          title={mainView === "multipane" ? "返回单对话" : "多屏并行"}
          aria-label="多屏并行"
          aria-pressed={mainView === "multipane"}
          className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-medium transition-colors ${
            mainView === "multipane"
              ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden lg:inline">多屏并行</span>
        </button>

        <button
          type="button"
          onClick={toggleTerminalOpen}
          title={`${t("terminalTitle")} (Ctrl+\`)`}
          aria-label={t("terminalTitle")}
          className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
            terminalOpen
              ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
        </button>

        <NotificationCenter />

        <div className="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={() => {
            if (!workPanelOpen) useAppStore.setState({ mainView: "chat" });
            setWorkPanelOpen(!workPanelOpen);
          }}
          title={panelShortcut ? `${t("workPanel")} (${panelShortcut})` : t("workPanel")}
          className={`flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11.5px] font-medium transition-colors ${
            workPanelOpen
              ? "bg-[var(--bg-active)] text-[var(--text-primary)] shadow-xs"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelRight className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">{t("workPanel")}</span>
        </button>
      </div>
    </header>
  );
}
