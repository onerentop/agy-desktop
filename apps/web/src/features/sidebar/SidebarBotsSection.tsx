import type { LongTermMemoryConfig, MemoryBotProfile, Session } from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  Inbox,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Settings,
  Users,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BotActivityInboxModal, CreateBotGroupModal } from "../projects/index.ts";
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
  const [botsSectionExpanded, setBotsSectionExpanded] = useState(true);
  const [createBotGroupOpen, setCreateBotGroupOpen] = useState(false);
  const [botInboxOpen, setBotInboxOpen] = useState(false);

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
                      onSetConfirmResetBotId(null);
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
                return (
                  <button
                    key={sess.id}
                    type="button"
                    onClick={() => onSelectSession(sess.id)}
                    className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-left text-xs transition-colors ${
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
                    <span className="min-w-0 flex-1 truncate font-medium">{sess.title}</span>
                    {isRunning && (
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--status-running)]" />
                    )}
                    <span className="shrink-0 rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-1.5 py-px font-mono text-[9.5px] font-medium tabular-nums text-[var(--status-accent)]">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <CreateBotGroupModal open={createBotGroupOpen} onClose={() => setCreateBotGroupOpen(false)} />
      <BotActivityInboxModal open={botInboxOpen} onClose={() => setBotInboxOpen(false)} />
    </div>
  );
}
