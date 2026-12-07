import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type Session,
} from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  Inbox,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { showToast } from "./ToastHost.tsx";

const LazyBotProfileSheet = lazy(() => import("../screens/hosts/BotProfileSheet.tsx"));
const LazyBotMemorySheet = lazy(() => import("../screens/hosts/BotMemorySheet.tsx"));
const LazyBotInboxSheet = lazy(() => import("../screens/hosts/BotInboxSheet.tsx"));
const LazyCreateBotGroupSheet = lazy(() => import("../screens/hosts/CreateBotGroupSheet.tsx"));

interface DrawerBotsSectionProps {
  open: boolean;
  normalizedQuery: string;
  sessionsByBotId: Map<string, Session[]>;
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onClose: () => void;
}

export function DrawerBotsSection({
  open,
  normalizedQuery,
  sessionsByBotId,
  activeSessionId,
  onSelectSession,
  onClose,
}: DrawerBotsSectionProps) {
  const longTermMemoryConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const sessions = useMobileStore((s) => s.sessions);
  const pendingApprovalCount = useMobileStore((s) => s.pendingApprovalCount);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const transcriptRunning = useMobileStore((s) => s.transcript.isRunning);
  const openOrCreateBotSession = useMobileStore((s) => s.openOrCreateBotSession);
  const resetBotConversation = useMobileStore((s) => s.resetBotConversation);
  const updateLongTermMemoryConfig = useMobileStore((s) => s.updateLongTermMemoryConfig);
  const deleteSession = useMobileStore((s) => s.deleteSession);

  const [botsExpanded, setBotsExpanded] = useState(true);
  const [editorTarget, setEditorTarget] = useState<MemoryBotProfile | "new" | null>(null);
  const [memoryTarget, setMemoryTarget] = useState<MemoryBotProfile | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [actionBot, setActionBot] = useState<MemoryBotProfile | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmDeleteBot, setConfirmDeleteBot] = useState(false);
  const [deletingBot, setDeletingBot] = useState(false);
  const [actionGroup, setActionGroup] = useState<Session | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);

  const closeActionSheet = useCallback(() => {
    setActionBot(null);
    setConfirmReset(false);
    setConfirmDeleteBot(false);
  }, []);

  const closeGroupActionSheet = useCallback(() => {
    setActionGroup(null);
    setConfirmDeleteGroup(false);
  }, []);

  useEscapeToClose(Boolean(actionBot), closeActionSheet);
  useEscapeToClose(Boolean(actionGroup), closeGroupActionSheet);

  const memoryBots = useMemo<MemoryBotProfile[]>(() => {
    if (!open) return [];
    const cfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const list = cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    const sorted = [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned));
    if (!normalizedQuery) return sorted;
    return sorted.filter(
      (b) =>
        b.name.toLowerCase().includes(normalizedQuery) ||
        b.description.toLowerCase().includes(normalizedQuery),
    );
  }, [open, longTermMemoryConfig, normalizedQuery]);

  const groupSessions = useMemo<Session[]>(() => {
    if (!open) return [];
    const list = sessions.filter(
      (s) =>
        !s.archived &&
        !s.isScheduled &&
        Array.isArray(s.participantBotIds) &&
        s.participantBotIds.length >= 2,
    );
    const filtered = normalizedQuery
      ? list.filter((s) => (s.title || "多 Bot 群聊").toLowerCase().includes(normalizedQuery))
      : list;
    return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [open, sessions, normalizedQuery]);

  const handleOpenBot = useCallback(
    async (bot: MemoryBotProfile) => {
      try {
        const target = await openOrCreateBotSession(bot);
        onSelectSession(target.id);
        onClose();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    },
    [openOrCreateBotSession, onSelectSession, onClose],
  );

  const handleResetBot = async (bot: MemoryBotProfile) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setResetting(true);
    try {
      const next = await resetBotConversation(bot);
      closeActionSheet();
      onSelectSession(next.id);
      onClose();
      showToast(`已重置「${bot.name}」的对话（长期记忆已保留）`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setResetting(false);
    }
  };

  const handleDeleteBot = async (bot: MemoryBotProfile) => {
    if (bot.isDefault || bot.id === DEFAULT_MEMORY_BOT_ID) return;
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (!confirmDeleteBot) {
      setConfirmReset(false);
      setConfirmDeleteBot(true);
      return;
    }
    setDeletingBot(true);
    try {
      const latest = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
      const remaining = latest.bots.filter((b) => b.id !== bot.id);
      const nextBots = remaining.length > 0 ? remaining : [DEFAULT_MEMORY_BOT_PROFILE];
      const nextDefaultId =
        latest.defaultBotId === bot.id
          ? (nextBots[0]?.id ?? DEFAULT_MEMORY_BOT_ID)
          : latest.defaultBotId;
      await updateLongTermMemoryConfig({
        defaultBotId: nextDefaultId,
        bots: nextBots,
      });
      const botSessions = (sessionsByBotId.get(bot.id) ?? []).filter(
        (s) => !s.participantBotIds || s.participantBotIds.length < 2,
      );
      for (const sess of botSessions) {
        await deleteSession(sess.id);
      }
      closeActionSheet();
      showToast(`已删除 Bot「${bot.name}」（远端长期记忆已保留）`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeletingBot(false);
    }
  };

  const handleDeleteGroup = async (sess: Session) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (!confirmDeleteGroup) {
      setConfirmDeleteGroup(true);
      return;
    }
    setDeletingGroup(true);
    try {
      await deleteSession(sess.id);
      closeGroupActionSheet();
      showToast(`已删除群聊「${sess.title || "多 Bot 群聊"}」`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeletingGroup(false);
    }
  };

  if (memoryBots.length === 0 && groupSessions.length === 0) return null;

  const isActionBotRunning = Boolean(
    actionBot &&
      (sessionsByBotId.get(actionBot.id) ?? []).some(
        (s) => s.workerStatus === "running" || (s.id === activeSessionId && transcriptRunning),
      ),
  );

  const actionSheet = actionBot ? (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭 Bot 操作菜单"
        onClick={closeActionSheet}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${actionBot.name} 操作菜单`}
        className="safe-pb relative z-10 w-full rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pb-4 pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[15px] font-bold text-[var(--text-primary)]">
              {actionBot.name}
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={closeActionSheet}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] enabled:active:scale-[0.96]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              const target = actionBot;
              closeActionSheet();
              setMemoryTarget(target);
            }}
            className="flex min-h-[48px] w-full items-center gap-3 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-left text-[13.5px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.98]"
          >
            <Brain className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span>检索与管理长期记忆</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = actionBot;
              closeActionSheet();
              if (!allowRemoteFullAccess) {
                showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                return;
              }
              setEditorTarget(target);
            }}
            className="flex min-h-[48px] w-full items-center gap-3 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-left text-[13.5px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.98]"
          >
            <Pencil className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <span>编辑人设与性格模板</span>
          </button>

          <button
            type="button"
            disabled={resetting}
            onClick={() => void handleResetBot(actionBot)}
            className={`flex min-h-[48px] w-full items-center gap-3 rounded-[13px] border px-3.5 py-2.5 text-left transition-colors enabled:active:scale-[0.98] disabled:opacity-50 ${
              confirmReset
                ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
            }`}
          >
            {resetting ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <RotateCcw className="h-4 w-4 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold">
                {confirmReset
                  ? isActionBotRunning
                    ? "再次点击中止生成并重置对话"
                    : "再次点击确认重置当前对话"
                  : "重置 / 清空当前对话"}
              </div>
              <div className="text-[11px] opacity-80">
                {isActionBotRunning
                  ? "该 Bot 正在回复中，确认后将先中止当前生成并归档旧记录，远端长期记忆不受影响"
                  : "归档旧聊天记录并开启干净窗口，远端 Hindsight 长期记忆不受影响"}
              </div>
            </div>
          </button>

          {!actionBot.isDefault && actionBot.id !== DEFAULT_MEMORY_BOT_ID ? (
            <button
              type="button"
              disabled={deletingBot}
              onClick={() => void handleDeleteBot(actionBot)}
              className={`flex min-h-[48px] w-full items-center gap-3 rounded-[13px] border px-3.5 py-2.5 text-left transition-colors enabled:active:scale-[0.98] disabled:opacity-50 ${
                confirmDeleteBot
                  ? "border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] text-[var(--status-danger-fg)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--status-danger-fg)]"
              }`}
            >
              {deletingBot ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold">
                  {confirmDeleteBot ? "再次点击确认删除该 Bot" : "删除 Bot"}
                </div>
                <div className="text-[11px] opacity-80">
                  移除该 Bot 及其单聊会话，远端 Hindsight 长期记忆不受影响
                </div>
              </div>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  ) : null;

  const groupActionSheet = actionGroup ? (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭群聊操作菜单"
        onClick={closeGroupActionSheet}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${actionGroup.title || "多 Bot 群聊"} 操作菜单`}
        className="safe-pb relative z-10 w-full rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pb-4 pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Users className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate text-[15px] font-bold text-[var(--text-primary)]">
              {actionGroup.title || "多 Bot 群聊"}
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={closeGroupActionSheet}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] enabled:active:scale-[0.96]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          disabled={deletingGroup}
          onClick={() => void handleDeleteGroup(actionGroup)}
          className={`flex min-h-[48px] w-full items-center gap-3 rounded-[13px] border px-3.5 py-2.5 text-left transition-colors enabled:active:scale-[0.98] disabled:opacity-50 ${
            confirmDeleteGroup
              ? "border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] text-[var(--status-danger-fg)]"
              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--status-danger-fg)]"
          }`}
        >
          {deletingGroup ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold">
              {confirmDeleteGroup ? "再次点击确认删除该群聊" : "删除群聊"}
            </div>
            <div className="text-[11px] opacity-80">删除本地群聊记录，不影响各 Bot 自身记忆库</div>
          </div>
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="mb-3">
      <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
        <button
          type="button"
          onClick={() => setBotsExpanded((v) => !v)}
          className="flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-[var(--text-primary)]"
        >
          {botsExpanded ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
          <span>Bots 助理</span>
        </button>
        <div className="flex items-center gap-0.5">
          <span className="mr-0.5 font-mono tabular-nums">{memoryBots.length}</span>
          <button
            type="button"
            aria-label="新建多 Bot 群聊"
            title="新建多 Bot 群聊"
            onClick={() => {
              if (!allowRemoteFullAccess) {
                showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                return;
              }
              setGroupSheetOpen(true);
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
          >
            <Users className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Bot 动态与定时任务"
            title="Bot 动态与定时任务"
            onClick={() => setInboxOpen(true)}
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
          >
            <Inbox className="h-3.5 w-3.5" />
            {pendingApprovalCount > 0 ? (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
              />
            ) : null}
          </button>
          <button
            type="button"
            aria-label="新建 Bot 助理"
            title="新建 Bot 助理"
            onClick={() => {
              if (!allowRemoteFullAccess) {
                showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                return;
              }
              setEditorTarget("new");
            }}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {botsExpanded ? (
        <div className="flex flex-col gap-0.5">
          {memoryBots.map((bot) => {
            const botSessions = (sessionsByBotId.get(bot.id) ?? []).filter(
              (s) => !s.participantBotIds || s.participantBotIds.length < 2,
            );
            const isActive = botSessions.some((s) => s.id === activeSessionId);
            const ltmActive = Boolean(
              longTermMemoryConfig?.enabled &&
                longTermMemoryConfig?.baseUrl?.trim() &&
                bot.memoryEnabled,
            );
            return (
              <div
                key={bot.id}
                className={`flex min-h-[42px] items-center gap-1.5 rounded-[10px] px-2 py-1 text-[12.5px] transition-colors ${
                  isActive
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                <button
                  type="button"
                  onClick={() => void handleOpenBot(bot)}
                  className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 text-left transition enabled:active:scale-[0.98]"
                >
                  <span className="truncate font-medium">{bot.name}</span>
                  {ltmActive ? (
                    <span
                      title="长期记忆已生效"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-success)]"
                    />
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={`检索与管理 ${bot.name} 记忆`}
                  onClick={() => setMemoryTarget(bot)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                >
                  <Brain className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`${bot.name} 更多操作`}
                  onClick={() => {
                    setConfirmReset(false);
                    setActionBot(bot);
                  }}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}

          {groupSessions.length > 0 ? (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-[var(--border-hairline)] pt-1.5">
              {groupSessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                const count = sess.participantBotIds?.length ?? 0;
                return (
                  <div
                    key={sess.id}
                    className={`flex min-h-[42px] items-center gap-1.5 rounded-[10px] px-2 py-1 text-[12.5px] transition-colors ${
                      isActive
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSession(sess.id);
                        onClose();
                      }}
                      className="flex min-h-[36px] min-w-0 flex-1 items-center gap-1.5 text-left transition enabled:active:scale-[0.98]"
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {sess.title || "多 Bot 群聊"}
                      </span>
                      <span className="shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--text-muted)]">
                        {count}人
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`${sess.title || "多 Bot 群聊"} 更多操作`}
                      onClick={() => {
                        setConfirmDeleteGroup(false);
                        setActionGroup(sess);
                      }}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {actionSheet && typeof document !== "undefined"
        ? createPortal(actionSheet, document.body)
        : actionSheet}

      {groupActionSheet && typeof document !== "undefined"
        ? createPortal(groupActionSheet, document.body)
        : groupActionSheet}

      {editorTarget ? (
        <Suspense fallback={null}>
          <LazyBotProfileSheet
            target={editorTarget}
            onClose={() => setEditorTarget(null)}
            onSaved={(savedBot) => {
              if (editorTarget === "new") {
                void handleOpenBot(savedBot);
              }
            }}
          />
        </Suspense>
      ) : null}

      {memoryTarget ? (
        <Suspense fallback={null}>
          <LazyBotMemorySheet bot={memoryTarget} onClose={() => setMemoryTarget(null)} />
        </Suspense>
      ) : null}

      {inboxOpen ? (
        <Suspense fallback={null}>
          <LazyBotInboxSheet
            onClose={() => setInboxOpen(false)}
            onSelectSession={(sid) => {
              onSelectSession(sid);
              onClose();
            }}
          />
        </Suspense>
      ) : null}

      {groupSheetOpen ? (
        <Suspense fallback={null}>
          <LazyCreateBotGroupSheet
            onClose={() => setGroupSheetOpen(false)}
            onCreated={(created) => {
              onSelectSession(created.id);
              onClose();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
