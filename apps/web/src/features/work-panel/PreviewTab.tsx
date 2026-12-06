import type {
  DetectedTerminalPort,
  PreviewChoiceSelection,
  PreviewConsoleEntry,
  PreviewTabState,
  PreviewTabsState,
  PreviewViewportPreset,
} from "@agy-desktop/shared";
import {
  ArrowLeft,
  ArrowRight,
  Bug,
  Check,
  Crosshair,
  ExternalLink,
  Flame,
  Globe,
  Monitor,
  Pause,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  Smartphone,
  Tablet,
  Terminal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { formatConsoleErrorsPrompt, formatPickedElementPrompt } from "./previewPromptUtils.ts";

const LOCAL_DEV_PRESETS = [
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:4173",
  "http://localhost:8080",
] as const;

export function PreviewTab({ suspended }: { suspended?: boolean }) {
  const { t } = useTranslation();
  const previewUrl = useAppStore((s) => s.workPanelPreviewUrl);
  const setPreviewUrl = useAppStore((s) => s.setWorkPanelPreviewUrl);
  const insertComposerText = useAppStore((s) => s.insertComposerText);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);
  const anyModalOverlayOpen = useAppStore((s): boolean => {
    if (
      s.commandPaletteOpen ||
      s.settingsOpen ||
      s.projectEditorTarget !== null ||
      s.instructionsModalProjectId !== undefined ||
      s.memoryModalProjectId !== null ||
      s.botMemoryModalBotId !== null ||
      s.createBotModalOpen ||
      s.worktreeMergeModalSessionId !== null ||
      s.worktreeDeleteModalSessionId !== null ||
      s.closeModalOpen ||
      s.notificationsOpen ||
      s.lightboxOpen ||
      s.cloneModalOpen ||
      s.onboardingOpen ||
      s.releaseNotesOpen ||
      s.liveVoiceOpen ||
      s.rewindModalOpen ||
      s.mainView !== "chat"
    ) {
      return true;
    }
    for (const key in s.openFloatingWidgets) {
      if (s.openFloatingWidgets[key]) return true;
    }
    return false;
  });
  const isSuspended = Boolean(suspended || anyModalOverlayOpen);

  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  const previewUrlRef = useRef(previewUrl);
  previewUrlRef.current = previewUrl;
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const [tabsState, setTabsState] = useState<PreviewTabsState>({
    activeTabId: null,
    tabs: [],
  });
  const [urlInput, setUrlInput] = useState(previewUrl || "http://localhost:5173");
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleEntries, setConsoleEntries] = useState<PreviewConsoleEntry[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<PreviewChoiceSelection | null>(null);
  const [sendingChoice, setSendingChoice] = useState(false);
  const [detectedPorts, setDetectedPorts] = useState<DetectedTerminalPort[]>([]);

  const activeTab: PreviewTabState | null =
    tabsState.tabs.find((tab) => tab.tabId === tabsState.activeTabId) ?? tabsState.tabs[0] ?? null;

  const hasTabs = tabsState.tabs.length > 0;
  const hasActiveUrl = previewUrl.trim().length > 0;
  const shouldMount = !isSuspended && (hasTabs || hasActiveUrl);

  const { errorCount, warningCount } = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const entry of consoleEntries) {
      if (entry.level === "error") errors += 1;
      else warnings += 1;
    }
    return { errorCount: errors, warningCount: warnings };
  }, [consoleEntries]);

  const sendChoiceToActiveSession = useCallback(
    async (choice: PreviewChoiceSelection) => {
      const promptText = (choice.prompt || choice.label).trim();
      if (!promptText) return;
      const targetSessionId = activeSessionIdRef.current;
      if (!targetSessionId) {
        insertComposerText(promptText);
        showToast(t("previewChoiceFilledToast", { label: choice.label }), "success");
        setSelectedChoice(null);
        return;
      }
      setSendingChoice(true);
      try {
        const res = await window.agyDesktop.agent.sendPrompt({
          sessionId: targetSessionId,
          text: promptText,
        });
        await refreshActiveTranscript();
        setSelectedChoice(null);
        showToast(
          res.queued ? t("promptQueued") : t("previewChoiceSentToast", { label: choice.label }),
          "success",
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      } finally {
        setSendingChoice(false);
      }
    },
    [insertComposerText, refreshActiveTranscript, showToast, t],
  );

  useEffect(() => {
    let active = true;
    void window.agyDesktop.preview
      .getState()
      .then((initial) => {
        if (active) setTabsState(initial);
      })
      .catch(() => {});
    const unsubState = window.agyDesktop.preview.onStateChange((next) => {
      if (!active) return;
      setTabsState(next);
    });
    const unsubPicked = window.agyDesktop.preview.onElementPicked((el) => {
      if (!active) return;
      insertComposerText(formatPickedElementPrompt(el));
      showToast(t("previewElementPickedToast", { selector: el.selector || el.tag }), "success");
    });
    const unsubChoice = window.agyDesktop.preview.onChoiceSelected((choice) => {
      if (!active) return;
      if (choice.autoSend) {
        void sendChoiceToActiveSession(choice);
      } else {
        setSelectedChoice(choice);
      }
    });
    const unsubConsole = window.agyDesktop.preview.onConsoleEntry((tabId, entry) => {
      if (!active) return;
      setTabsState((curr) => {
        if (curr.activeTabId === tabId) {
          setConsoleEntries((prev) => [...prev.slice(-79), entry]);
        }
        return curr;
      });
    });
    void window.agyDesktop.terminal
      .listDetectedPorts()
      .then((ports) => {
        if (active && Array.isArray(ports)) setDetectedPorts(ports.slice(0, 6));
      })
      .catch(() => {});
    const unsubPort = window.agyDesktop.terminal.onPortDetected((detected) => {
      if (!active) return;
      setDetectedPorts((prev) => {
        const filtered = prev.filter((item) => item.url !== detected.url);
        return [detected, ...filtered].slice(0, 6);
      });
    });
    return () => {
      active = false;
      unsubState();
      unsubPicked();
      unsubChoice();
      unsubConsole();
      unsubPort();
    };
  }, [insertComposerText, sendChoiceToActiveSession, showToast, t]);

  const activeTabId = activeTab?.tabId ?? null;
  const activeTabUrl = activeTab?.url ?? null;
  const activeTabIsLocalHtml = activeTab?.isLocalHtml ?? false;

  const consoleRefreshKey = activeTabId ? `${activeTabId}:${activeTabUrl ?? ""}` : "";
  useEffect(() => {
    if (!consoleRefreshKey || !activeTabId) {
      setConsoleEntries([]);
      return;
    }
    let active = true;
    void window.agyDesktop.preview
      .getConsoleEntries(activeTabId)
      .then((list) => {
        if (active) setConsoleEntries(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeTabId, consoleRefreshKey]);

  const prevSyncedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (activeTabId && activeTabUrl && activeTabUrl !== "about:blank") {
      setUrlInput(activeTabUrl);
      if (!activeTabIsLocalHtml && prevSyncedUrlRef.current !== activeTabUrl) {
        prevSyncedUrlRef.current = activeTabUrl;
        setPreviewUrl(activeTabUrl);
      }
    } else if (!activeTabId && previewUrl) {
      setUrlInput(previewUrl);
    }
  }, [activeTabId, activeTabUrl, activeTabIsLocalHtml, previewUrl, setPreviewUrl]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !shouldMount) {
      if (mountedRef.current) {
        mountedRef.current = false;
        void window.agyDesktop.preview.unmount();
      }
      return;
    }

    let cancelled = false;
    const readBounds = () => {
      const rect = el.getBoundingClientRect();
      // Inset left edge by 2px so native WebContentsView never occludes the left resize handle
      return {
        x: Math.round(rect.left) + 2,
        y: Math.round(rect.top),
        width: Math.max(0, Math.round(rect.width) - 2),
        height: Math.round(rect.height),
      };
    };

    const syncBounds = (initialMount = false) => {
      const bounds = readBounds();
      if (initialMount) {
        mountedRef.current = true;
        void window.agyDesktop.preview
          .mount(bounds, previewUrlRef.current || undefined)
          .then((next) => {
            if (!cancelled) setTabsState(next);
          })
          .catch(() => {});
      } else {
        void window.agyDesktop.preview.setBounds(bounds);
      }
    };

    const onWindowResize = () => syncBounds(false);

    syncBounds(true);
    const observer = new ResizeObserver(onWindowResize);
    observer.observe(el);
    window.addEventListener("resize", onWindowResize);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      observer.disconnect();
      window.removeEventListener("resize", onWindowResize);
      void window.agyDesktop.preview.unmount();
    };
  }, [shouldMount]);

  const handleNavigate = async (explicitTarget?: string) => {
    const target = (explicitTarget ?? urlInput).trim();
    if (!target) return;
    if (explicitTarget !== undefined) {
      setUrlInput(target);
    }
    setPreviewUrl(target);
    const next = await window.agyDesktop.preview.navigate(target, activeTab?.tabId);
    setTabsState(next);
  };

  const handleCreateTab = async () => {
    const next = await window.agyDesktop.preview.createTab();
    setTabsState(next);
    setUrlInput("http://localhost:5173");
  };

  const handleActivateTab = async (tabId: string) => {
    const next = await window.agyDesktop.preview.activateTab(tabId);
    setTabsState(next);
  };

  const handleCloseTab = async (tabId: string) => {
    const next = await window.agyDesktop.preview.closeTab(tabId);
    setTabsState(next);
    if (next.tabs.length === 0) {
      setPreviewUrl("");
    }
  };

  const consoleBadgeCount = activeTab?.consoleErrorCount ?? errorCount;
  const isEmptyViewport =
    !shouldMount || (!activeTab && !hasActiveUrl) || activeTab?.url === "about:blank";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Compact Multi-Tab Strip — shown cleanly when tabs exist */}
      {hasTabs && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1">
          {tabsState.tabs.map((tab) => {
            const isActive = tab.tabId === activeTab?.tabId;
            const displayTitle =
              tab.title && tab.title !== "New Tab"
                ? tab.title
                : tab.url && tab.url !== "about:blank"
                  ? tab.url.replace(/^https?:\/\//i, "")
                  : t("previewNewTab");
            return (
              <div
                key={tab.tabId}
                className={`group flex h-6 max-w-[176px] shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors ${
                  isActive
                    ? "border-[var(--border-strong)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]"
                    : "border-transparent bg-transparent text-[var(--text-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleActivateTab(tab.tabId)}
                  title={tab.localFilePath ?? tab.url}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {tab.isLocalHtml ? (
                    <Flame className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
                  ) : (
                    <Globe className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span className="truncate">{displayTitle}</span>
                </button>
                {tab.isLocalHtml && (
                  <span className="shrink-0 rounded bg-[var(--status-success)]/15 px-1 text-[9.5px] font-medium text-[var(--status-success)]">
                    {t("previewLocalHtmlBadge")}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={t("previewCloseTab")}
                  title={t("previewCloseTab")}
                  onClick={() => void handleCloseTab(tab.tabId)}
                  className={`shrink-0 rounded p-0.5 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                    isActive
                      ? "opacity-70 hover:opacity-100"
                      : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  }`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => void handleCreateTab()}
            title={t("previewNewTab")}
            aria-label={t("previewNewTab")}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Unified Single-Row Industrial Navigation Bar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            disabled={!activeTab?.canGoBack}
            onClick={() => void window.agyDesktop.preview.goBack(activeTab?.tabId)}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeTab?.canGoForward}
            onClick={() => void window.agyDesktop.preview.goForward(activeTab?.tabId)}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeTab}
            onClick={() => void window.agyDesktop.preview.reload(activeTab?.tabId)}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${activeTab?.isLoading ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Integrated Rounded Address Input */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 transition-colors focus-within:border-[var(--border-strong)]">
          {activeTabIsLocalHtml ? (
            <Flame className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
          ) : (
            <Globe className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
          )}
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") void handleNavigate();
            }}
            placeholder="http://localhost:5173"
            className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>

        {/* Viewport Emulation Preset Pill */}
        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
          {(
            [
              {
                key: "desktop" as const,
                icon: Monitor,
                title: "桌面视图 (100%)",
                isActive: (activeTab?.viewportPreset ?? "desktop") === "desktop",
              },
              {
                key: "mobile" as const,
                icon: Smartphone,
                title: "手机视口 (390×844)",
                isActive:
                  activeTab?.viewportPreset === "mobile" ||
                  activeTab?.viewportPreset === "mobile-landscape",
              },
              {
                key: "tablet" as const,
                icon: Tablet,
                title: "平板视口 (768×1024)",
                isActive:
                  activeTab?.viewportPreset === "tablet" ||
                  activeTab?.viewportPreset === "tablet-landscape",
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                disabled={!activeTab}
                title={item.title}
                onClick={async () => {
                  const next = await window.agyDesktop.preview.setViewportPreset(
                    item.key,
                    activeTab?.tabId,
                  );
                  setTabsState(next);
                }}
                className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors disabled:opacity-30 ${
                  item.isActive
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
          {activeTab && activeTab.viewportPreset && activeTab.viewportPreset !== "desktop" && (
            <button
              type="button"
              title="旋转横竖屏"
              onClick={async () => {
                const cur = activeTab.viewportPreset ?? "desktop";
                const toggled: PreviewViewportPreset =
                  cur === "mobile"
                    ? "mobile-landscape"
                    : cur === "mobile-landscape"
                      ? "mobile"
                      : cur === "tablet"
                        ? "tablet-landscape"
                        : "tablet";
                const next = await window.agyDesktop.preview.setViewportPreset(
                  toggled,
                  activeTab.tabId,
                );
                setTabsState(next);
              }}
              className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RotateCw className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Grouped Right Action Pill */}
        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
          <button
            type="button"
            disabled={!activeTab || activeTab.url === "about:blank"}
            onClick={() =>
              void window.agyDesktop.preview.setElementPicker(
                !activeTab?.pickerActive,
                activeTab?.tabId,
              )
            }
            title={
              activeTab?.pickerActive ? t("previewPickerActiveHint") : t("previewPickerTooltip")
            }
            className={`flex h-6 w-6 items-center justify-center rounded-md transition-colors disabled:opacity-30 ${
              activeTab?.pickerActive
                ? "bg-[var(--status-running)]/20 text-[var(--status-running)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeTab}
            onClick={() => setConsoleOpen((v) => !v)}
            title={t("previewConsoleTooltip")}
            className={`relative flex h-6 w-6 items-center justify-center rounded-md transition-colors disabled:opacity-30 ${
              consoleOpen
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Bug className="h-3.5 w-3.5" />
            {consoleBadgeCount > 0 && (
              <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--status-error)] px-1 font-mono text-[9px] font-semibold text-[var(--status-contrast)]">
                {consoleBadgeCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => void window.agyDesktop.preview.openExternal(activeTab?.url || urlInput)}
            title={t("openExternal")}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Detected Local Dev Server Ports Bar */}
      {detectedPorts.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/60 px-2.5 py-1 text-[11px]">
          <Terminal className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
          <span className="shrink-0 text-[var(--text-muted)]">探测到服务:</span>
          {detectedPorts.map((item) => (
            <button
              key={`${item.terminalId}-${item.port}`}
              type="button"
              onClick={() => void handleNavigate(item.url)}
              title={`点击预览 ${item.url}`}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                activeTabUrl === item.url
                  ? "border-[var(--status-success)]/50 bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>:{item.port}</span>
            </button>
          ))}
        </div>
      )}

      {/* Element Picker Active Banner */}
      {activeTab?.pickerActive && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--status-running)]/30 bg-[var(--status-running)]/10 px-3 py-1 text-[11px] text-[var(--status-running)]">
          <div className="flex min-w-0 items-center gap-1.5">
            <Crosshair className="h-3 w-3 shrink-0" />
            <span className="truncate">{t("previewPickerActiveHint")}</span>
          </div>
          <button
            type="button"
            onClick={() => void window.agyDesktop.preview.setElementPicker(false, activeTab.tabId)}
            className="shrink-0 rounded-md border border-[var(--status-running)]/30 px-1.5 py-0.5 font-mono text-[10px] hover:bg-[var(--status-running)]/15"
          >
            Esc
          </button>
        </div>
      )}

      {/* Interactive Choice Confirmation Bar */}
      {selectedChoice && (!activeTab || selectedChoice.tabId === activeTab.tabId) && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--status-success)]/30 bg-[var(--status-success)]/10 px-3 py-1.5 text-[11.5px]">
          <div className="flex min-w-0 items-center gap-1.5">
            <Check className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
            <span className="shrink-0 text-[var(--text-secondary)]">
              {t("previewChoiceSelectedLabel")}:
            </span>
            <strong className="truncate font-medium text-[var(--text-primary)]">
              {selectedChoice.label}
            </strong>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={sendingChoice}
              onClick={() => void sendChoiceToActiveSession(selectedChoice)}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Send className="h-3 w-3" />
              <span>{t("previewChoiceSendNow")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                insertComposerText((selectedChoice.prompt || selectedChoice.label).trim());
                showToast(
                  t("previewChoiceFilledToast", { label: selectedChoice.label }),
                  "success",
                );
                setSelectedChoice(null);
              }}
              className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {t("previewChoiceFillComposer")}
            </button>
            <button
              type="button"
              aria-label={t("dismiss")}
              onClick={() => setSelectedChoice(null)}
              className="rounded-md p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Native WebContentsView Mount Host */}
      <div
        ref={containerRef}
        className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-canvas)] p-4 text-xs text-[var(--text-muted)]"
      >
        {isSuspended ? (
          <div className="flex max-w-[260px] items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 px-4 py-3 text-[var(--text-secondary)] shadow-sm backdrop-blur-sm">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-muted)]">
              <Pause className="h-3.5 w-3.5" />
            </div>
            <span className="text-[11.5px] leading-snug">{t("previewPaused")}</span>
          </div>
        ) : isEmptyViewport ? (
          <div className="flex w-full max-w-[300px] flex-col items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-center shadow-sm">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-secondary)]">
              <Globe className="h-4 w-4" />
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              {t("previewEmptyHint")}
            </p>
            <div className="flex w-full flex-wrap justify-center gap-1.5 pt-0.5">
              {LOCAL_DEV_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void handleNavigate(preset)}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {preset.replace(/^https?:\/\//i, "")}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* Collapsible Bottom Console Drawer Card (auto-resizes native WebContentsView above) */}
      {consoleOpen && (
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2">
          <div className="flex max-h-44 flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-sm">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/60 px-2.5 py-1.5 text-[11px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <Bug className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                <span className="truncate font-medium text-[var(--text-primary)]">
                  {t("previewConsoleTitle", { count: consoleEntries.length })}
                </span>
                {errorCount > 0 && (
                  <span className="inline-flex shrink-0 items-center rounded bg-[var(--status-error)]/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--status-error)]">
                    {errorCount}
                  </span>
                )}
                {warningCount > 0 && (
                  <span className="inline-flex shrink-0 items-center rounded bg-[var(--status-warning)]/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--status-warning)]">
                    {warningCount}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {consoleEntries.length > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={!activeSessionId}
                      onClick={() => {
                        if (!activeSessionId) return;
                        const prompt = formatConsoleErrorsPrompt(
                          activeTab?.url ?? urlInput,
                          consoleEntries,
                        );
                        if (!prompt) return;
                        void window.agyDesktop.agent
                          .sendPrompt({ sessionId: activeSessionId, text: prompt })
                          .then(() => showToast(t("previewConsoleSentToast"), "success"))
                          .catch((err) =>
                            showToast(err instanceof Error ? err.message : String(err), "error"),
                          );
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
                    >
                      <Send className="h-2.5 w-2.5" />
                      <span>{t("previewSendConsoleErrors")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConsoleEntries([]);
                        void window.agyDesktop.preview.clearConsoleEntries(activeTab?.tabId);
                      }}
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {t("clear")}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setConsoleOpen(false)}
                  className="rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2 font-mono text-[10.5px]">
              {consoleEntries.length === 0 ? (
                <div className="py-3 text-center font-sans text-[11px] text-[var(--text-muted)]">
                  {t("previewConsoleEmpty")}
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {consoleEntries.map((item) => {
                    const isError = item.level === "error";
                    return (
                      <div
                        key={item.id}
                        className={`flex items-start gap-2 rounded-lg border px-2 py-1 break-all ${
                          isError
                            ? "border-[var(--status-error)]/30 bg-[var(--status-error)]/8 text-[var(--status-error)]"
                            : "border-[var(--status-warning)]/30 bg-[var(--status-warning)]/8 text-[var(--status-warning)]"
                        }`}
                      >
                        <span
                          className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                            isError ? "bg-[var(--status-error)]" : "bg-[var(--status-warning)]"
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <span>{item.message}</span>
                          {item.sourceId && (
                            <span className="ml-1.5 text-[9.5px] opacity-75">
                              {item.sourceId}
                              {item.line ? `:${item.line}` : ""}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
