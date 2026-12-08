import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  type LongTermMemoryConfig,
  type MemoryBotProfile,
  type Session,
} from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  Inbox,
  MoreHorizontal,
  Pencil,
  Plus,
  Rocket,
  RotateCcw,
  Settings,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import {
  BotActivityInboxModal,
  CreateBotGroupModal,
  DeployDevSquadModal,
} from "../projects/index.ts";
import { EMPTY_SESSIONS, MENU_ITEM_CLS } from "./sidebarUtils.ts";

export interface SidebarBotsSectionProps {
  memoryBots: MemoryBotProfile[];
  sessionsByBotId: Map<string, Session[]>;
  botGroupSessions: Session[];
  activeSessionId: string | null;
  runningSessions: Record<string, boolean>;
  ltmConfig: LongTermMemoryConfig | undefined;
  openBotMenuId: string | null;
  confirmResetBotId: string | null;
  resettingBotId: string | null;
  onSetOpenBotMenuId: (updater: (prev: string | null) => string | null) => void;
  onSetConfirmResetBotId: (id: string | null) => void;
  onOpenBot: (bot: MemoryBotProfile) => void;
  onResetBotConversation: (bot: MemoryBotProfile) => void;
  onSelectSession: (sessionId: string) => void;
  onOpenCreateBotModal: () => void;
  onOpenBotMemoryModal: (botId: string) => void;
  onOpenBotSettings: () => void;
}

export function SidebarBotsSection({
  memoryBots,
  sessionsByBotId,
  botGroupSessions,
  activeSessionId,
  runningSessions,
  ltmConfig,
  openBotMenuId,
  confirmResetBotId,
  resettingBotId,
  onSetOpenBotMenuId,
  onSetConfirmResetBotId,
  onOpenBot,
  onResetBotConversation,
  onSelectSession,
  onOpenCreateBotModal,
  onOpenBotMemoryModal,
  onOpenBotSettings,
}: SidebarBotsSectionProps) {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const deleteSession = useAppStore((s) => s.deleteSession);
  const updateSession = useAppStore((s) => s.updateSession);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const projects = useAppStore((s) => s.projects);
  const showToast = useAppStore((s) => s.showToast);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const proj of projects) {
      map.set(proj.id, proj.name);
    }
    return map;
  }, [projects]);

  const [botsSectionExpanded, setBotsSectionExpanded] = useState(true);
  const [createBotGroupOpen, setCreateBotGroupOpen] = useState(false);
  const [deploySquadOpen, setDeploySquadOpen] = useState(false);
  const [botInboxOpen, setBotInboxOpen] = useState(false);
  const [confirmDeleteBotId, setConfirmDeleteBotId] = useState<string | null>(null);
  const [deletingBotId, setDeletingBotId] = useState<string | null>(null);
  const [openGroupMenuId, setOpenGroupMenuId] = useState<string | null>(null);
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [groupNameDraft, setGroupNameDraft] = useState("");
  const groupRenameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renamingGroupId) {
      groupRenameInputRef.current?.focus();
      groupRenameInputRef.current?.select();
    }
  }, [renamingGroupId]);

  useEffect(() => {
    if (!openGroupMenuId) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("[data-sidebar-menu]")) return;
      setOpenGroupMenuId(null);
      setConfirmDeleteGroupId(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setOpenGroupMenuId(null);
        setConfirmDeleteGroupId(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openGroupMenuId]);

  const handleDeleteBot = async (bot: MemoryBotProfile) => {
    if (bot.isDefault || bot.id === DEFAULT_MEMORY_BOT_ID) return;
    const botSessions = sessionsByBotId.get(bot.id) ?? EMPTY_SESSIONS;
    if (botSessions.some((s) => runningSessions[s.id])) {
      showToast(
        isZh
          ? `「${bot.name}」正在回复中，请先停止生成后再删除`
          : `"${bot.name}" is still running. Stop it before deleting.`,
        "info",
      );
      return;
    }
    setDeletingBotId(bot.id);
    try {
      const latestLtm =
        useAppStore.getState().config.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
      const remaining = latestLtm.bots.filter((b) => b.id !== bot.id);
      const nextBots = remaining.length > 0 ? remaining : [DEFAULT_MEMORY_BOT_PROFILE];
      const nextDefaultId =
        latestLtm.defaultBotId === bot.id
          ? (nextBots[0]?.id ?? DEFAULT_MEMORY_BOT_ID)
          : latestLtm.defaultBotId;
      await updateConfig({
        longTermMemory: {
          ...latestLtm,
          defaultBotId: nextDefaultId,
          bots: nextBots,
        },
      });
      for (const sess of botSessions) {
        await deleteSession(sess.id);
      }
      onSetOpenBotMenuId(() => null);
      setConfirmDeleteBotId(null);
      showToast(
        isZh
          ? `已删除 Bot「${bot.name}」（远端 Hindsight 长期记忆已保留）`
          : `Deleted Bot "${bot.name}" (remote Hindsight memories preserved)`,
        "info",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeletingBotId(null);
    }
  };

  const handleDeleteGroupSession = async (sess: Session) => {
    if (runningSessions[sess.id]) {
      showToast(
        isZh
          ? "该群聊正在生成回复，请先停止后再删除"
          : "This group chat is still running. Stop it before deleting.",
        "info",
      );
      return;
    }
    setDeletingGroupId(sess.id);
    try {
      await deleteSession(sess.id);
      const policies = useAppStore.getState().config.groupChatPolicies;
      if (policies && sess.id in policies) {
        const nextPolicies = { ...policies };
        delete nextPolicies[sess.id];
        await updateConfig({ groupChatPolicies: nextPolicies });
      }
      setOpenGroupMenuId(null);
      setConfirmDeleteGroupId(null);
      showToast(isZh ? `已删除群聊「${sess.title}」` : `Deleted group "${sess.title}"`, "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeletingGroupId(null);
    }
  };

  const commitGroupRename = async (sess: Session) => {
    const trimmed = groupNameDraft.trim().slice(0, 80);
    setRenamingGroupId(null);
    if (!trimmed || trimmed === sess.title) return;
    try {
      await updateSession({ id: sess.id, title: trimmed });
      showToast(t("sessionRenamed"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div className="mb-3">
      <div className="group/bots-sec mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        <button
          type="button"
          onClick={() => setBotsSectionExpanded((prev) => !prev)}
          className="flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-[var(--text-primary)]"
        >
          {botsSectionExpanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
          <span>{t("ltmSidebarBots")}</span>
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setDeploySquadOpen(true)}
            title={isZh ? "一键部署软件研发自主战队" : "Deploy Autonomous Dev Squad"}
            aria-label={isZh ? "一键部署软件研发自主战队" : "Deploy Autonomous Dev Squad"}
            className="rounded-md p-1 text-[var(--status-accent)] transition-colors hover:bg-[var(--status-accent-soft)]"
          >
            <Rocket className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCreateBotGroupOpen(true)}
            title={isZh ? "新建群聊" : "New Bot Group"}
            aria-label={isZh ? "新建群聊" : "New Bot Group"}
            className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Users className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setBotInboxOpen(true)}
            title={isZh ? "Bot 动态收件箱" : "Bot Activity Inbox"}
            aria-label={isZh ? "Bot 动态收件箱" : "Bot Activity Inbox"}
            className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Inbox className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenCreateBotModal}
            title={t("ltmAddBot")}
            aria-label={t("ltmAddBot")}
            className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenBotSettings}
            title={t("ltmManageBotsTitle")}
            aria-label={t("ltmManageBotsTitle")}
            className="rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3 w-3" />
          </button>
        </div>
      </div>

      {botsSectionExpanded && (
        <div className="flex flex-col gap-0.5">
          {memoryBots.map((bot) => {
            const botSessions = sessionsByBotId.get(bot.id) ?? EMPTY_SESSIONS;
            const hasActiveSession = botSessions.some((s) => s.id === activeSessionId);
            const isBotRunning = botSessions.some((s) => runningSessions[s.id]);
            const ltmActive = Boolean(
              ltmConfig?.enabled && ltmConfig?.baseUrl?.trim() && bot.memoryEnabled,
            );
            const canDeleteBot = !bot.isDefault && bot.id !== DEFAULT_MEMORY_BOT_ID;
            return (
              <div
                key={bot.id}
                className={`group/bot flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs transition-colors ${
                  hasActiveSession
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Bot
                  className={`h-3.5 w-3.5 shrink-0 ${
                    hasActiveSession ? "text-[var(--status-accent)]" : "text-[var(--text-muted)]"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => onOpenBot(bot)}
                  onContextMenu={(ev) => {
                    ev.preventDefault();
                    setOpenGroupMenuId(null);
                    setConfirmDeleteGroupId(null);
                    onSetConfirmResetBotId(null);
                    setConfirmDeleteBotId(null);
                    onSetOpenBotMenuId(() => bot.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="truncate font-medium">{bot.name}</span>
                  {isBotRunning ? (
                    <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]" />
                  ) : ltmActive ? (
                    <span
                      title={t("ltmMemoryActiveDot")}
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-success)]"
                    />
                  ) : null}
                </button>
                <div className="relative flex shrink-0 items-center gap-0.5" data-sidebar-menu>
                  <button
                    type="button"
                    onClick={() => onOpenBotMemoryModal(bot.id)}
                    title={t("ltmOpenBotMemoryTitle", { name: bot.name })}
                    aria-label={t("ltmOpenBotMemoryTitle", { name: bot.name })}
                    className="rounded-md p-1 text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] group-hover/bot:opacity-100 group-focus-within/bot:opacity-100 focus-visible:opacity-100"
                  >
                    <Brain className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenGroupMenuId(null);
                      setConfirmDeleteGroupId(null);
                      onSetConfirmResetBotId(null);
                      setConfirmDeleteBotId(null);
                      onSetOpenBotMenuId((prev) => (prev === bot.id ? null : bot.id));
                    }}
                    title={t("ltmBotMenuMore")}
                    aria-label={t("ltmBotMenuMore")}
                    aria-expanded={openBotMenuId === bot.id}
                    className={`rounded-md p-1 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                      openBotMenuId === bot.id
                        ? "opacity-100 bg-[var(--bg-surface)] text-[var(--text-primary)]"
                        : "opacity-0 group-hover/bot:opacity-100 group-focus-within/bot:opacity-100 focus-visible:opacity-100"
                    }`}
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>

                  {openBotMenuId === bot.id && (
                    <div
                      role="menu"
                      className="absolute top-full right-0 z-30 mt-1 w-52 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 shadow-[var(--ds-shadow-popover)]"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSetOpenBotMenuId(() => null);
                          onOpenBotMemoryModal(bot.id);
                        }}
                        className={MENU_ITEM_CLS}
                      >
                        <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>{t("ltmOpenBotMemoryTitle", { name: bot.name })}</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        disabled={resettingBotId === bot.id}
                        title={t("ltmBotResetChatHint")}
                        onClick={() => {
                          setConfirmDeleteBotId(null);
                          if (confirmResetBotId !== bot.id) {
                            onSetConfirmResetBotId(bot.id);
                            return;
                          }
                          onResetBotConversation(bot);
                        }}
                        className={`${MENU_ITEM_CLS} ${
                          confirmResetBotId === bot.id
                            ? "bg-[var(--status-warning)]/12 font-medium text-[var(--status-warning)]"
                            : ""
                        }`}
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {confirmResetBotId === bot.id
                            ? t("ltmBotResetChatConfirm")
                            : t("ltmBotResetChat")}
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSetOpenBotMenuId(() => null);
                          onOpenBotSettings();
                        }}
                        className={MENU_ITEM_CLS}
                      >
                        <Settings className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>{t("ltmBotEditPersonaBtn")}</span>
                      </button>

                      {canDeleteBot && (
                        <>
                          <div className="my-1 border-t border-[var(--border-subtle)]" />
                          <button
                            type="button"
                            role="menuitem"
                            disabled={deletingBotId === bot.id}
                            onClick={() => {
                              onSetConfirmResetBotId(null);
                              if (confirmDeleteBotId !== bot.id) {
                                setConfirmDeleteBotId(bot.id);
                                return;
                              }
                              void handleDeleteBot(bot);
                            }}
                            className={`${MENU_ITEM_CLS} ${
                              confirmDeleteBotId === bot.id
                                ? "bg-[var(--status-danger-soft)] font-medium text-[var(--status-danger)]"
                                : "text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)]"
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {confirmDeleteBotId === bot.id
                                ? isZh
                                  ? "再次点击确认删除 Bot"
                                  : "Click again to delete Bot"
                                : isZh
                                  ? "删除 Bot"
                                  : "Delete Bot"}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {botGroupSessions.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-[var(--border-subtle)]/60 pt-1">
              {botGroupSessions.map((sess) => {
                const isActive = activeSessionId === sess.id;
                const isRunning = runningSessions[sess.id] === true;
                const count = sess.participantBotIds?.length ?? 0;
                const boundProjectName = sess.projectId
                  ? (projectNameById.get(sess.projectId) ?? null)
                  : null;
                const isRenaming = renamingGroupId === sess.id;
                const isMenuOpen = openGroupMenuId === sess.id;
                return (
                  <div
                    key={sess.id}
                    className={`group/grp flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs transition-colors ${
                      isActive
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Users
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isActive ? "text-[var(--status-accent)]" : "text-[var(--text-muted)]"
                      }`}
                    />
                    {isRenaming ? (
                      <input
                        ref={groupRenameInputRef}
                        type="text"
                        value={groupNameDraft}
                        onChange={(e) => setGroupNameDraft(e.target.value)}
                        onBlur={() => void commitGroupRename(sess)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void commitGroupRename(sess);
                          } else if (e.key === "Escape") {
                            setRenamingGroupId(null);
                          }
                        }}
                        className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectSession(sess.id)}
                        onContextMenu={(ev) => {
                          ev.preventDefault();
                          onSetOpenBotMenuId(() => null);
                          setConfirmDeleteBotId(null);
                          setConfirmDeleteGroupId(null);
                          setOpenGroupMenuId(sess.id);
                        }}
                        className="flex min-w-0 flex-1 flex-col items-start text-left"
                      >
                        <div className="flex w-full min-w-0 items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate font-medium">{sess.title}</span>
                          {isRunning && (
                            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]" />
                          )}
                        </div>
                        {boundProjectName && (
                          <span className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-[10px] text-[var(--text-muted)]">
                            <FolderGit2 className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{boundProjectName}</span>
                            {sess.permissionMode === "auto" && (
                              <span className="shrink-0 rounded bg-[var(--status-accent-soft)] px-1 font-mono text-[9px] text-[var(--status-accent)]">
                                AUTO
                              </span>
                            )}
                          </span>
                        )}
                      </button>
                    )}

                    <span className="shrink-0 rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-1.5 py-px font-mono text-[9.5px] font-medium tabular-nums text-[var(--status-accent)]">
                      {count}
                    </span>

                    <div className="relative flex shrink-0 items-center" data-sidebar-menu>
                      <button
                        type="button"
                        onClick={() => {
                          onSetOpenBotMenuId(() => null);
                          setConfirmDeleteBotId(null);
                          setConfirmDeleteGroupId(null);
                          setOpenGroupMenuId((prev) => (prev === sess.id ? null : sess.id));
                        }}
                        title={isZh ? "群聊更多操作" : "Group actions"}
                        aria-label={isZh ? "群聊更多操作" : "Group actions"}
                        aria-expanded={isMenuOpen}
                        className={`rounded-md p-1 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                          isMenuOpen
                            ? "opacity-100 bg-[var(--bg-surface)] text-[var(--text-primary)]"
                            : "opacity-0 group-hover/grp:opacity-100 group-focus-within/grp:opacity-100 focus-visible:opacity-100"
                        }`}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          className="absolute top-full right-0 z-30 mt-1 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1 shadow-[var(--ds-shadow-popover)]"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenGroupMenuId(null);
                              setGroupNameDraft(sess.title);
                              setRenamingGroupId(sess.id);
                            }}
                            className={MENU_ITEM_CLS}
                          >
                            <Pencil className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{isZh ? "重命名群聊" : "Rename Group"}</span>
                          </button>

                          <div className="my-1 border-t border-[var(--border-subtle)]" />
                          <button
                            type="button"
                            role="menuitem"
                            disabled={deletingGroupId === sess.id}
                            onClick={() => {
                              if (confirmDeleteGroupId !== sess.id) {
                                setConfirmDeleteGroupId(sess.id);
                                return;
                              }
                              void handleDeleteGroupSession(sess);
                            }}
                            className={`${MENU_ITEM_CLS} ${
                              confirmDeleteGroupId === sess.id
                                ? "bg-[var(--status-danger-soft)] font-medium text-[var(--status-danger)]"
                                : "text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)]"
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {confirmDeleteGroupId === sess.id
                                ? isZh
                                  ? "再次点击确认删除"
                                  : "Click again to delete"
                                : isZh
                                  ? "删除群聊"
                                  : "Delete Group"}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <CreateBotGroupModal open={createBotGroupOpen} onClose={() => setCreateBotGroupOpen(false)} />
      <DeployDevSquadModal open={deploySquadOpen} onClose={() => setDeploySquadOpen(false)} />
      <BotActivityInboxModal open={botInboxOpen} onClose={() => setBotInboxOpen(false)} />
    </div>
  );
}
