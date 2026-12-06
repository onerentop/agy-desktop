import { DEFAULT_MEMORY_BOT_PROFILE, type MemoryBotProfile } from "@agy-desktop/shared";
import { Bot, Check, Loader2, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useAppStore } from "../../stores/appStore.ts";

export interface CreateBotGroupModalProps {
  open: boolean;
  onClose: () => void;
}

const MIN_PARTICIPANTS = 2;
const MAX_PARTICIPANTS = 5;

export function CreateBotGroupModal({ open, onClose }: CreateBotGroupModalProps) {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  const ltmBots = useAppStore((s) => s.config.longTermMemory?.bots);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, {
    active: open,
    onEscape: onClose,
  });

  const bots = useMemo<MemoryBotProfile[]>(
    () => (ltmBots && ltmBots.length > 0 ? ltmBots : [DEFAULT_MEMORY_BOT_PROFILE]),
    [ltmBots],
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(bots.slice(0, Math.min(2, bots.length)).map((b) => b.id));
    setTitle("");
    setCreating(false);
  }, [open, bots]);

  const autoTitle = useMemo(() => {
    const names = selectedIds
      .map((id) => bots.find((b) => b.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    if (names.length === 0) return isZh ? "Bot 群聊室" : "Bot Group Chat";
    return names.join(" · ");
  }, [selectedIds, bots, isZh]);

  if (!open) return null;

  const toggleBot = (botId: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(botId)) {
        return prev.filter((id) => id !== botId);
      }
      if (prev.length >= MAX_PARTICIPANTS) {
        showToast(
          isZh ? `最多选择 ${MAX_PARTICIPANTS} 个 Bot` : `Select up to ${MAX_PARTICIPANTS} Bots`,
          "info",
        );
        return prev;
      }
      return [...prev, botId];
    });
  };

  const canCreate = selectedIds.length >= MIN_PARTICIPANTS && !creating;

  const handleCreate = async () => {
    const primaryBotId = selectedIds[0];
    if (!canCreate || !primaryBotId) return;
    setCreating(true);
    try {
      const finalTitle = title.trim() || autoTitle;
      const created = await window.agyDesktop.sessions.create({
        projectId: null,
        title: finalTitle,
        botId: primaryBotId,
        participantBotIds: selectedIds,
      });
      await refreshProjectsAndSessions();
      await selectSession(created.id);
      showToast(isZh ? "Bot 群聊室已创建" : "Bot group chat created", "success");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "新建 Bot 群聊室" : "New Bot Group Chat"}
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 flex max-h-[calc(100vh-48px)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Users className="h-4 w-4 shrink-0 text-[var(--status-accent)]" />
            <span className="truncate">{isZh ? "新建 Bot 群聊室" : "New Bot Group Chat"}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          <div>
            <label
              htmlFor="bot-group-title"
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {isZh ? "群聊名称（可选）" : "Group Name (Optional)"}
            </label>
            <input
              id="bot-group-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={autoTitle}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--text-secondary)]">
                {isZh
                  ? `选择参会 Bot（${MIN_PARTICIPANTS}–${MAX_PARTICIPANTS} 个）`
                  : `Select Participant Bots (${MIN_PARTICIPANTS}–${MAX_PARTICIPANTS})`}
              </span>
              <span className="font-mono text-[var(--text-muted)]">
                {selectedIds.length}/{MAX_PARTICIPANTS}
              </span>
            </div>

            {bots.length < MIN_PARTICIPANTS ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                {isZh
                  ? "至少需要 2 个 Bot 才能创建群聊，请先新建更多 Bot。"
                  : "At least 2 Bots are required to start a group chat."}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {bots.map((bot) => {
                  const selected = selectedIds.includes(bot.id);
                  const orderIdx = selectedIds.indexOf(bot.id);
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleBot(bot.id)}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                        selected
                          ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          selected
                            ? "border-[var(--status-accent)] bg-[var(--status-accent)] text-[var(--status-contrast)]"
                            : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
                        }`}
                      >
                        {selected && <Check className="h-3 w-3" />}
                      </span>
                      <Bot className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                            {bot.name}
                          </span>
                          {orderIdx === 0 && (
                            <span className="rounded-full border border-[var(--status-accent-border)] bg-[var(--bg-surface)] px-1.5 py-px text-[9.5px] font-medium text-[var(--status-accent)]">
                              {isZh ? "主发言" : "Primary"}
                            </span>
                          )}
                        </div>
                        {bot.description && (
                          <div className="truncate text-[10.5px] text-[var(--text-muted)]">
                            {bot.description}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            disabled={!canCreate}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{isZh ? "创建群聊室" : "Create Group"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
