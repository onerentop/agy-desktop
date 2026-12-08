import {
  DEFAULT_MEMORY_BOT_PROFILE,
  type GroupDiscussionMode,
  type MemoryBotProfile,
  type PermissionMode,
} from "@agy-desktop/shared";
import { Bot, Check, FolderGit2, Loader2, ShieldCheck, Users, X } from "lucide-react";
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
  const projects = useAppStore((s) => s.projects);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const updateConfig = useAppStore((s) => s.updateConfig);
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

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const activeSessionProjectId = useMemo(() => {
    if (!activeSessionId) return null;
    return sessions.find((s) => s.id === activeSessionId)?.projectId ?? null;
  }, [activeSessionId, sessions]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState<string>("");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("ask");
  const [discussionMode, setDiscussionMode] = useState<GroupDiscussionMode>("relay");
  const [maxRounds, setMaxRounds] = useState<number>(3);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(bots.slice(0, Math.min(2, bots.length)).map((b) => b.id));
    setTitle("");
    setProjectId(activeSessionProjectId ?? "");
    setPermissionMode(activeSessionProjectId ? "accept-edits" : "ask");
    setDiscussionMode("relay");
    setMaxRounds(3);
    setCreating(false);
  }, [open, bots, activeSessionProjectId]);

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
      const boundProjectId = projectId.trim() || null;
      const created = await window.agyDesktop.sessions.create({
        projectId: boundProjectId,
        title: finalTitle,
        botId: primaryBotId,
        participantBotIds: selectedIds,
        permissionMode: boundProjectId ? permissionMode : "ask",
      });
      if (discussionMode !== "relay") {
        const currentPolicies = useAppStore.getState().config.groupChatPolicies ?? {};
        await updateConfig({
          groupChatPolicies: {
            ...currentPolicies,
            [created.id]: {
              mode: discussionMode,
              maxRounds:
                discussionMode === "roundtable"
                  ? Math.max(1, Math.min(5, maxRounds))
                  : discussionMode === "independent_review"
                    ? 2
                    : 1,
            },
          },
        });
      }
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

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="bot-group-project"
                className="mb-1 flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                <FolderGit2 className="h-3 w-3 text-[var(--text-muted)]" />
                <span>{isZh ? "绑定项目仓库" : "Bind Project"}</span>
              </label>
              <select
                id="bot-group-project"
                value={projectId}
                onChange={(e) => {
                  const next = e.target.value;
                  setProjectId(next);
                  if (!next) {
                    setPermissionMode("ask");
                  } else if (permissionMode === "ask") {
                    setPermissionMode("accept-edits");
                  }
                }}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              >
                <option value="">{isZh ? "不绑定（纯 Bot 闲聊）" : "None (Pure Bot Chat)"}</option>
                {activeProjects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="bot-group-permission"
                className="mb-1 flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                <ShieldCheck className="h-3 w-3 text-[var(--text-muted)]" />
                <span>{isZh ? "执行权限" : "Execution Mode"}</span>
              </label>
              <select
                id="bot-group-permission"
                value={projectId ? permissionMode : "ask"}
                disabled={!projectId}
                onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
              >
                <option value="ask">
                  {isZh ? "审慎询问（只读/需确认）" : "Ask (Confirm edits)"}
                </option>
                <option value="accept-edits">
                  {isZh ? "自动改文件（命令仍确认）" : "Accept Edits"}
                </option>
                <option value="auto">
                  {isZh ? "全自动免审批（持续修 Bug）" : "Auto (Autonomous)"}
                </option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="bot-group-mode"
                className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {isZh ? "讨论协作模式" : "Discussion Mode"}
              </label>
              <select
                id="bot-group-mode"
                value={discussionMode}
                onChange={(e) => setDiscussionMode(e.target.value as GroupDiscussionMode)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              >
                <option value="relay">{isZh ? "串行接力（Relay）" : "Relay"}</option>
                <option value="roundtable">
                  {isZh ? "多轮圆桌闭环（Roundtable）" : "Roundtable"}
                </option>
                <option value="independent_review">
                  {isZh ? "双盲独立评审（Blind Review）" : "Independent Review"}
                </option>
                <option value="parallel">{isZh ? "全员并行（Parallel）" : "Parallel"}</option>
              </select>
            </div>

            {discussionMode === "roundtable" ? (
              <div>
                <label
                  htmlFor="bot-group-rounds"
                  className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {isZh ? "圆桌最大轮次（1–5）" : "Max Rounds (1–5)"}
                </label>
                <select
                  id="bot-group-rounds"
                  value={maxRounds}
                  onChange={(e) => setMaxRounds(Number(e.target.value))}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {isZh ? `最多 ${n} 轮` : `Up to ${n} rounds`}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-end pb-1 text-[10.5px] leading-snug text-[var(--text-muted)]">
                {projectId
                  ? isZh
                    ? "已绑定项目：Bot 可直接读写源码并执行单测，受各自角色沙箱约束。"
                    : "Bound to project: Bots can inspect & edit workspace files."
                  : isZh
                    ? "未绑定项目时群聊运行在隔离沙盒，无法直接改代码。"
                    : "Unbound groups run in isolated pure-bot workspace."}
              </div>
            )}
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
